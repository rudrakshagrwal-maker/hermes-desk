use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashMap, process::Stdio, sync::Arc, time::Duration};
use tauri::{Emitter, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    net::{TcpListener, TcpStream},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::{mpsc, oneshot, Mutex},
    time::timeout,
};
use tokio_tungstenite::{
    client_async,
    tungstenite::{client::IntoClientRequest, Message},
};
use url::Url;

type Reply = Result<Value, String>;

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Machine {
    #[serde(default)]
    ssh: Option<String>,
    #[serde(default)]
    identity: Option<String>,
}

impl Machine {
    fn name(&self) -> &str {
        self.ssh.as_deref().unwrap_or("local")
    }

    fn validate(&self) -> Result<(), String> {
        if let Some(identity) = &self.identity {
            if self.ssh.is_none()
                || identity.is_empty()
                || identity.len() > 64
                || !identity
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_-.".contains(&byte))
                || identity == "."
                || identity == ".."
            {
                return Err("Enter the file name of a key in your .ssh folder.".into());
            }
        }
        if let Some(target) = &self.ssh {
            let Some((user, host)) = target.split_once('@') else {
                return Err("Enter SSH as user@host.".into());
            };
            let valid = |s: &str| {
                !s.is_empty()
                    && s.len() <= 96
                    && !s.starts_with('-')
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            };
            if !valid(user) || !valid(host) {
                return Err("Use the SSH host name or IPv4 address and its user.".into());
            }
        }
        Ok(())
    }

    fn hermes(&self, args: &[&str]) -> Command {
        if let Some(target) = &self.ssh {
            let mut cmd = ssh(self.identity.as_deref());
            // Only fixed, application-owned argv is passed to the remote shell.
            let remote = format!(
                "PATH=\"$HOME/.local/bin:/opt/homebrew/bin:$PATH\" hermes {}",
                args.join(" ")
            );
            cmd.arg("--").arg(target).arg(remote);
            cmd
        } else {
            let mut cmd = Command::new(hermes_program());
            cmd.args(args);
            silent(&mut cmd);
            cmd
        }
    }
}

/// The local Hermes CLI. Windows resolves `hermes` through PATH as before. Apps opened
/// from Finder get a minimal PATH, so macOS also tries the usual install folders.
fn hermes_program() -> std::ffi::OsString {
    #[cfg(target_os = "macos")]
    if let Some(found) = find_hermes(
        std::env::var_os("PATH").as_deref(),
        std::env::var_os("HOME").as_deref(),
    ) {
        return found.into_os_string();
    }
    "hermes".into()
}

#[cfg(any(target_os = "macos", test))]
fn find_hermes(
    path: Option<&std::ffi::OsStr>,
    home: Option<&std::ffi::OsStr>,
) -> Option<std::path::PathBuf> {
    use std::path::{Path, PathBuf};
    let mut dirs: Vec<PathBuf> = path.map(|p| std::env::split_paths(p).collect()).unwrap_or_default();
    if let Some(home) = home {
        dirs.push(Path::new(home).join(".local").join("bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.into_iter()
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("hermes"))
        .find(|candidate| executable(candidate))
}

#[cfg(all(unix, any(target_os = "macos", test)))]
fn executable(path: &std::path::Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

#[cfg(all(not(unix), test))]
fn executable(path: &std::path::Path) -> bool {
    path.is_file()
}

fn silent(cmd: &mut Command) {
    cmd.kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
}

fn ssh(identity: Option<&str>) -> Command {
    let mut cmd = Command::new("ssh");
    silent(&mut cmd);
    cmd.args([
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "ConnectTimeout=8",
    ]);
    if let Some(identity) = identity {
        cmd.args(["-o", "IdentitiesOnly=yes"]);
        cmd.arg("-i").arg(format!("~/.ssh/{identity}"));
    }
    cmd
}

#[derive(Clone)]
struct Endpoint {
    port: u16,
    instance: String,
}

fn endpoint(value: &Value) -> Result<Endpoint, String> {
    let endpoint = &value["endpoint"];
    let origin = endpoint["api_origin"]
        .as_str()
        .ok_or("Gateway endpoint is missing.")?;
    let url = Url::parse(origin).map_err(|_| "Gateway endpoint is invalid.")?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("The Hermes gateway must report a loopback HTTP origin.".into());
    }
    Ok(Endpoint {
        port: url.port().ok_or("Gateway port is missing.")?,
        instance: endpoint["instance_id"]
            .as_str()
            .ok_or("Gateway instance is missing.")?
            .into(),
    })
}

struct Tickets {
    _child: Child,
    writer: ChildStdin,
    reader: Lines<BufReader<ChildStdout>>,
    endpoint: Endpoint,
    next: u64,
}

impl Tickets {
    async fn line(&mut self) -> Reply {
        let line = timeout(Duration::from_secs(8), self.reader.next_line())
            .await
            .map_err(|_| "Gateway ticket timed out.")?
            .map_err(|_| "Gateway ticket channel failed.")?
            .ok_or("Gateway ticket channel closed.")?;
        serde_json::from_str(&line).map_err(|_| "Gateway ticket channel sent invalid data.".into())
    }

    async fn open(machine: &Machine) -> Result<Self, String> {
        let output = timeout(
            Duration::from_secs(11),
            machine.hermes(&["gateway", "attach", "--json"]).output(),
        )
        .await
        .map_err(|_| "Hermes gateway discovery timed out.")?
        .map_err(|_| "Hermes CLI or SSH is unavailable.")?;
        if !output.status.success() {
            return Err(
                "Hermes gateway is unavailable on this machine. Start Hermes there and reconnect."
                    .into(),
            );
        }
        let response: Value = serde_json::from_slice(&output.stdout)
            .map_err(|_| "Hermes did not return an attach endpoint.")?;
        let expected = endpoint(&response)?;
        let mut child = machine
            .hermes(&["gateway", "tickets", "--serve", "--json"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "Could not open the Hermes ticket channel.")?;
        let writer = child
            .stdin
            .take()
            .ok_or("Gateway ticket input is unavailable.")?;
        let reader = BufReader::new(
            child
                .stdout
                .take()
                .ok_or("Gateway ticket output is unavailable.")?,
        )
        .lines();
        let mut active = Self {
            _child: child,
            writer,
            reader,
            endpoint: expected,
            next: 0,
        };
        let hello = active.line().await?;
        let current = endpoint(&hello)?;
        if hello["type"] != "hello"
            || hello["protocol"] != 1
            || current.instance != active.endpoint.instance
            || current.port != active.endpoint.port
        {
            return Err("The Hermes gateway changed during attach. Reconnect.".into());
        }
        Ok(active)
    }

    async fn mint(&mut self, purpose: &str, profile: Option<&str>) -> Result<String, String> {
        self.next += 1;
        let mut request = json!({ "id": self.next, "purpose": purpose });
        if let Some(profile) = profile {
            request["profile"] = json!(profile);
        }
        self.writer
            .write_all(format!("{request}\n").as_bytes())
            .await
            .map_err(|_| "Gateway ticket channel closed.")?;
        let response = self.line().await?;
        if response["ok"] != true || response["id"] != self.next {
            return Err("Hermes refused this request for the selected profile.".into());
        }
        Ok(response["ticket"]
            .as_str()
            .ok_or("Hermes did not return a ticket.")?
            .into())
    }
}

async fn dial(machine: &Machine, port: u16) -> Result<TcpStream, String> {
    let port = if let Some(target) = &machine.ssh {
        ssh_forward(target.clone(), machine.identity.clone(), port).await?
    } else {
        port
    };
    TcpStream::connect(("127.0.0.1", port))
        .await
        .map_err(|_| "Hermes gateway is unavailable.".into())
}

struct Call {
    method: String,
    params: Value,
    response_id: Option<String>,
    reply: oneshot::Sender<Reply>,
}
#[derive(Default)]
struct Connection {
    tickets: Mutex<Option<Tickets>>,
    calls: Mutex<Option<mpsc::Sender<Call>>>,
}
#[derive(Default)]
pub struct Engine(Mutex<HashMap<String, Arc<Connection>>>);

impl Engine {
    async fn connect(&self, machine: &Machine) -> Result<Arc<Connection>, String> {
        machine.validate()?;
        let mut connections = self.0.lock().await;
        if connections.len() >= 8 && !connections.contains_key(machine.name()) {
            return Err("Disconnect a computer before adding another.".into());
        }
        Ok(connections
            .entry(machine.name().to_owned())
            .or_default()
            .clone())
    }
}

impl Connection {
    async fn ticket(
        &self,
        machine: &Machine,
        purpose: &str,
        profile: Option<&str>,
    ) -> Result<(u16, String), String> {
        let mut state = self.tickets.lock().await;
        if state.is_none() {
            *state = Some(Tickets::open(machine).await?);
        }
        let server = state.as_mut().ok_or("Gateway connection is unavailable.")?;
        match server.mint(purpose, profile).await {
            Ok(ticket) => Ok((server.endpoint.port, ticket)),
            Err(error) => {
                *state = None;
                Err(error)
            }
        }
    }

    async fn socket(
        &self,
        machine: &Machine,
        app: tauri::AppHandle,
    ) -> Result<mpsc::Sender<Call>, String> {
        let mut state = self.calls.lock().await;
        if let Some(calls) = state.as_ref().filter(|calls| !calls.is_closed()) {
            return Ok(calls.clone());
        }
        let (port, ticket) = self.ticket(machine, "interactive", None).await?;
        let socket = dial(machine, port).await?;
        let mut request = format!("ws://127.0.0.1:{port}/api/ws")
            .into_client_request()
            .map_err(|_| "Invalid gateway request.")?;
        request.headers_mut().insert(
            "Sec-WebSocket-Protocol",
            format!("hermes-gateway-v1, hermes-gateway-ticket.{ticket}")
                .parse()
                .map_err(|_| "Invalid gateway credential.")?,
        );
        let (mut ws, response) = timeout(Duration::from_secs(12), client_async(request, socket))
            .await
            .map_err(|_| "The gateway connection timed out.")?
            .map_err(|_| "The gateway rejected the connection.")?;
        if response
            .headers()
            .get("Sec-WebSocket-Protocol")
            .and_then(|value| value.to_str().ok())
            != Some("hermes-gateway-v1")
        {
            return Err("The gateway did not negotiate the Hermes protocol.".into());
        }
        let (sender, mut receiver) = mpsc::channel::<Call>(24);
        let name = machine.name().to_owned();
        tokio::spawn(async move {
            let mut pending = HashMap::<u64, oneshot::Sender<Reply>>::new();
            let mut next = 0_u64;
            let mut clarifications = std::collections::HashSet::<String>::new();
            loop {
                tokio::select! {
                    Some(call) = receiver.recv() => {
                        pending.retain(|_, reply| !reply.is_closed());
                        if let Some(request) = call.response_id {
                            if !clarifications.remove(&request) {
                                let _ = call.reply.send(Err("This request is no longer waiting.".into()));
                                continue;
                            }
                            let response = json!({"jsonrpc": "2.0", "id": request, "result": call.params});
                            if ws.send(Message::Text(response.to_string().into())).await.is_err() { break; }
                            let _ = call.reply.send(Ok(json!({"ok": true})));
                            continue;
                        }
                        next += 1;
                        let frame = json!({ "jsonrpc": "2.0", "id": next, "method": call.method, "params": call.params });
                        pending.insert(next, call.reply);
                        if ws.send(Message::Text(frame.to_string().into())).await.is_err() { break; }
                    }
                    message = ws.next() => {
                        match message {
                            Some(Ok(Message::Text(message))) => {
                                let Ok(mut frame) = serde_json::from_str::<Value>(message.as_str()) else { continue };
                                if let Some(reply) = frame["id"].as_u64().filter(|_| frame.get("method").is_none()).and_then(|id| pending.remove(&id)) {
                                    let result = if !frame["error"].is_null() { Err(rpc_error(&frame["error"])) }
                                        else { Ok(frame["result"].take()) };
                                    let _ = reply.send(result);
                                } else if frame.get("method").is_some() {
                                    if frame["params"]["type"] == "request.cancel" {
                                        if let Some(id) = frame["params"]["payload"]["id"].as_str() { clarifications.remove(id); }
                                    } else if frame["method"] == "clarify" {
                                        if let Some(id) = frame["id"].as_str() {
                                            if clarifications.len() < 100 { clarifications.insert(id.to_owned()); }
                                        }
                                    }
                                    let _ = app.emit("hermes-event", json!({ "machine": name, "frame": frame }));
                                }
                            }
                            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                            _ => {}
                        }
                    }
                    else => break,
                }
            }
            let _ = app.emit("hermes-disconnect", name);
        });
        *state = Some(sender.clone());
        Ok(sender)
    }
}

fn rpc_error(error: &Value) -> String {
    match error["code"].as_i64() {
        Some(-32601) => "This Hermes gateway does not support that action.".into(),
        Some(-32602) => "Hermes rejected the entered options.".into(),
        _ => {
            "Hermes could not complete that request. Check the connection and the selected profile."
                .into()
        }
    }
}

fn profile_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}

#[tauri::command]
pub async fn rpc(
    machine: Machine,
    method: String,
    params: Value,
    engine: State<'_, Engine>,
    app: tauri::AppHandle,
) -> Reply {
    let allowed = [
        "profiles.list",
        "profiles.describe",
        "profiles.create",
        "profiles.configure",
        "runtime.describe",
        "session.list",
        "session.create",
        "session.resume",
        "session.title",
        "session.info",
        "session.interrupt",
        "prompt.submit",
        "session.events.since",
        "approval.pending",
        "approval.received",
        "approval.respond",
        "image.attach_bytes",
        "clarify.respond",
        "groups.list",
        "groups.create",
        "groups.state",
        "groups.send",
        "groups.log",
        "mcp.servers.status",
        "connectors.list",
    ];
    if !allowed.contains(&method.as_str()) {
        return Err("Unsupported Hermes action.".into());
    }
    let connection = engine.connect(&machine).await?;
    let (send, reply) = oneshot::channel();
    let deadline = if method == "profiles.create" { 300 } else { 30 };
    connection
        .socket(&machine, app)
        .await?
        .send(Call {
            method,
            params,
            response_id: None,
            reply: send,
        })
        .await
        .map_err(|_| "Gateway disconnected.")?;
    timeout(Duration::from_secs(deadline), reply)
        .await
        .map_err(|_| "The request timed out.")?
        .map_err(|_| "Gateway disconnected before the result arrived.".to_string())?
}

#[tauri::command]
pub async fn answer_clarification(
    machine: Machine,
    request: String,
    answers: Value,
    engine: State<'_, Engine>,
    app: tauri::AppHandle,
) -> Reply {
    if request.is_empty() || request.len() > 128 || !answers.is_object() {
        return Err("Invalid clarification answer.".into());
    }
    let connection = engine.connect(&machine).await?;
    let (send, receive) = oneshot::channel();
    connection
        .socket(&machine, app)
        .await?
        .send(Call {
            method: String::new(),
            params: json!({"answers": answers, "outcome": "submitted"}),
            response_id: Some(request),
            reply: send,
        })
        .await
        .map_err(|_| "Gateway disconnected.")?;
    timeout(Duration::from_secs(8), receive)
        .await
        .map_err(|_| "The answer timed out.")?
        .map_err(|_| "Gateway disconnected before the answer was sent.".to_string())?
}

fn scoped_route(method: &str, path: &str) -> bool {
    if !path.starts_with("/api/")
        || path.contains("..")
        || path.contains('%')
        || path.contains('\\')
        || path.contains('#')
        || path.contains('?')
    {
        return false;
    }
    match (method, path) {
        (
            "GET",
            "/api/status"
            | "/api/config"
            | "/api/config/schema"
            | "/api/env"
            | "/api/model/info"
            | "/api/model/options"
            | "/api/oauth/providers"
            | "/api/cron/jobs"
            | "/api/plugins/kanban/board"
            | "/api/sessions/search"
            | "/api/analytics",
        ) => true,
        ("PUT", "/api/config" | "/api/env")
        | ("POST", "/api/audio/transcribe" | "/api/cron/jobs" | "/api/plugins/kanban/tasks") => {
            true
        }
        ("GET", p) if p.starts_with("/api/sessions/") && p.ends_with("/messages") => true,
        ("PATCH" | "DELETE" | "POST", p) if p.starts_with("/api/cron/jobs/") => true,
        _ => false,
    }
}

fn hidden_key(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    (key.contains("key")
        && (key.contains("api") || key.contains("access") || key.contains("private")))
        || [
            "token",
            "password",
            "secret",
            "authorization",
            "cookie",
            "headers",
            "credentials",
            "env",
            "args",
        ]
        .iter()
        .any(|word| key == *word || key.ends_with(&format!("_{word}")))
        || key.ends_with("_url")
        || key == "url"
        || key == "command"
}

fn mask_config(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                if hidden_key(key) {
                    let configured = match value {
                        Value::Null => false,
                        Value::String(s) => !s.is_empty(),
                        Value::Array(v) => !v.is_empty(),
                        Value::Object(v) => !v.is_empty(),
                        _ => true,
                    };
                    *value = json!({"configured": configured, "masked": true});
                } else {
                    mask_config(value);
                }
            }
        }
        Value::Array(values) => values.iter_mut().for_each(mask_config),
        _ => {}
    }
}

fn env_metadata(value: Value) -> Value {
    let Some(entries) = value.as_object() else {
        return json!({});
    };
    Value::Object(
        entries
            .iter()
            .map(|(key, row)| {
                (
                    key.clone(),
                    json!({
                        "is_set": row["is_set"].as_bool(), "provider": row["provider"].as_str(),
                        "category": row["category"].as_str()
                    }),
                )
            })
            .collect(),
    )
}

#[tauri::command]
pub async fn rest(
    machine: Machine,
    method: String,
    path: String,
    profile: String,
    query: Vec<(String, String)>,
    body: Option<Value>,
    engine: State<'_, Engine>,
) -> Reply {
    if !scoped_route(&method, &path)
        || !profile_name(&profile)
        || query.iter().any(|(key, _)| key == "profile")
    {
        return Err("Unsupported Hermes request.".into());
    }
    let connection = engine.connect(&machine).await?;
    let (port, ticket) = connection
        .ticket(&machine, "native-http", Some(&profile))
        .await?;
    let url = if machine.ssh.is_some() {
        // This listener starts SSH on accept, including for HTTP client's own socket.
        format!(
            "http://127.0.0.1:{}{path}",
            ssh_forward(
                machine.ssh.clone().ok_or("SSH host is missing.")?,
                machine.identity.clone(),
                port
            )
            .await?
        )
    } else {
        format!("http://127.0.0.1:{port}{path}")
    };
    let mut url = Url::parse(&url).map_err(|_| "Invalid gateway URL.")?;
    url.query_pairs_mut()
        .append_pair("profile", &profile)
        .extend_pairs(query);
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(22))
        .build()
        .map_err(|_| "Could not prepare the HTTP connection.")?;
    let method =
        reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| "Invalid HTTP method.")?;
    let mut response = client
        .request(method.clone(), url)
        .header("X-Hermes-Gateway-Ticket", ticket);
    if let Some(body) = body {
        response = response.json(&body);
    }
    let response = response
        .send()
        .await
        .map_err(|_| "The Hermes HTTP request failed.")?;
    if !response.status().is_success() {
        return Err(format!(
            "Hermes request failed (HTTP {}).",
            response.status().as_u16()
        ));
    }
    if response.status() == reqwest::StatusCode::NO_CONTENT {
        return Ok(json!({}));
    }
    let mut value = response
        .json::<Value>()
        .await
        .map_err(|_| "Hermes returned unreadable data.")?;
    if path == "/api/config" || path == "/api/config/schema" {
        mask_config(&mut value);
    }
    if method == reqwest::Method::GET && path == "/api/env" {
        value = env_metadata(value);
    }
    if path == "/api/oauth/providers" {
        value = json!({ "providers": value["providers"].as_array().into_iter().flatten()
            .map(|row| json!({"id":row["id"], "name":row["name"], "logged_in":row["status"]["logged_in"], "failed":row["status"]["error"].is_string()}))
            .collect::<Vec<_>>() });
    }
    Ok(value)
}

async fn ssh_forward(target: String, identity: Option<String>, port: u16) -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|_| "Could not open the SSH tunnel.")?;
    let local = listener
        .local_addr()
        .map_err(|_| "SSH tunnel address is unavailable.")?
        .port();
    tokio::spawn(async move {
        let Ok(Ok((socket, _))) = timeout(Duration::from_secs(7), listener.accept()).await else {
            return;
        };
        let Ok(mut child) = ssh(identity.as_deref())
            .arg("-W")
            .arg(format!("127.0.0.1:{port}"))
            .arg("--")
            .arg(target)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
        else {
            return;
        };
        let (Some(mut input), Some(mut output)) = (child.stdin.take(), child.stdout.take()) else {
            return;
        };
        let (mut reader, mut writer) = socket.into_split();
        tokio::select! {
            _ = async { let _ = tokio::io::copy(&mut reader, &mut input).await; let _ = input.shutdown().await;
                let _ = std::future::pending::<()>().await; } => {},
            _ = async { let _ = tokio::io::copy(&mut output, &mut writer).await; let _ = writer.shutdown().await; } => {},
        }
    });
    Ok(local)
}

#[tauri::command]
pub async fn transcribe_local(endpoint: String, data_url: String, mime_type: String) -> Reply {
    let url = Url::parse(&endpoint).map_err(|_| "Enter a local voice endpoint.")?;
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || data_url.len() > 32 * 1024 * 1024
        || !data_url.starts_with("data:audio/")
    {
        return Err("Use an HTTP voice endpoint on 127.0.0.1 with an explicit port.".into());
    }
    let response = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|_| "Could not initialize voice.")?
        .post(url)
        .json(&json!({"data_url":data_url,"mime_type":mime_type}))
        .send()
        .await
        .map_err(|_| "Local voice engine is unavailable.")?;
    if !response.status().is_success() {
        return Err("Local voice engine rejected the recording.".into());
    }
    let value: Value = response
        .json()
        .await
        .map_err(|_| "The voice engine returned unreadable data.")?;
    let text = value["text"]
        .as_str()
        .ok_or("The voice engine must return a text field.")?;
    Ok(json!({"text": text}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_arbitrary_hosts_and_paths() {
        assert!(Machine {
            ssh: Some("user@example.test".into()),
            identity: None
        }
        .validate()
        .is_ok());
        assert!(Machine {
            ssh: Some("user@host;command".into()),
            identity: None
        }
        .validate()
        .is_err());
        assert!(!scoped_route("GET", "/api/env/reveal"));
        assert!(!scoped_route("GET", "/api/sessions/%2e%2e/messages"));
        assert!(scoped_route("GET", "/api/sessions/run_1/messages"));
    }

    #[cfg(unix)]
    #[test]
    fn finds_hermes_on_path_then_local_bin() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("hermes-desk-find-{}", std::process::id()));
        let bin = root.join("bin");
        let local = root.join(".local").join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&local).unwrap();
        let cli = local.join("hermes");
        std::fs::write(&cli, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        // An empty PATH folder falls through to ~/.local/bin; relative PATH entries are ignored.
        let path = std::env::join_paths([bin.as_os_str(), "relative".as_ref()]).unwrap();
        assert_eq!(find_hermes(Some(&path), Some(root.as_os_str())), Some(cli.clone()));
        // A non-executable file on PATH is skipped.
        std::fs::write(bin.join("hermes"), "").unwrap();
        assert_eq!(find_hermes(Some(&path), Some(root.as_os_str())), Some(cli));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn masks_nested_credentials_but_retains_config_fields() {
        let mut config = json!({"model":{"default":"haiku", "api_key":"private-value"},"mcp_servers":{"x":{"env":{"A":"private-value"}, "enabled":true}}});
        mask_config(&mut config);
        assert_eq!(config["model"]["default"], "haiku");
        assert_eq!(config["model"]["api_key"]["configured"], true);
        assert!(!config.to_string().contains("private-value"));
    }
}
