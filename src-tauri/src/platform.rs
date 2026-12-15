use std::{env, path::PathBuf};
use tokio::process::Command;

#[cfg(target_os = "macos")]
fn mac_home() -> Option<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

pub fn orca_data_dir() -> Option<(PathBuf, &'static [&'static str])> {
    #[cfg(windows)]
    return Some((PathBuf::from(env::var_os("APPDATA")?), &[]));
    #[cfg(target_os = "macos")]
    return Some((mac_home()?, &["Library", "Application Support"]));
    #[cfg(not(any(windows, target_os = "macos")))]
    None
}

#[cfg(any(test, target_os = "macos"))]
fn find_hermes(
    path: Option<&std::ffi::OsStr>,
    home: Option<&std::path::Path>,
    homebrew: &std::path::Path,
    executable: impl Fn(&std::path::Path) -> bool,
) -> Option<PathBuf> {
    path.into_iter()
        .flat_map(env::split_paths)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("hermes"))
        .chain(home.map(|dir| dir.join(".local/bin/hermes")))
        .chain(std::iter::once(homebrew.to_path_buf()))
        .find(|file| executable(file))
}

pub fn local_hermes() -> Command {
    #[cfg(target_os = "macos")]
    {
        use std::{os::unix::fs::PermissionsExt, path::Path};

        let home = mac_home();
        let path = env::var_os("PATH");
        let homebrew = Path::new("/opt/homebrew/bin/hermes");
        let hermes = find_hermes(path.as_deref(), home.as_deref(), homebrew, |file| {
            file.metadata()
                .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        });
        let mut cmd = Command::new(hermes.unwrap_or_else(|| homebrew.to_path_buf()));
        if env::var_os("HERMES_HOME").is_none_or(|value| value.is_empty()) {
            if let Some(home) = home {
                cmd.env("HERMES_HOME", home.join(".hermes"));
            }
        }
        cmd
    }
    #[cfg(not(target_os = "macos"))]
    Command::new("hermes")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn hermes_discovery_prefers_path_then_user_install_then_homebrew() {
        let root = env::temp_dir();
        let first = root.join("path-first").join("hermes");
        let second = root.join("path-second").join("hermes");
        let local = root.join(".local/bin/hermes");
        let brew = root.join("brew/bin/hermes");
        let path = env::join_paths([
            first.parent().unwrap(),
            second.parent().unwrap(),
            std::path::Path::new("relative"),
        ])
        .unwrap();
        let select = |preferred: &[&PathBuf]| {
            find_hermes(Some(&path), Some(&root), &brew, |p| {
                p == std::path::Path::new("relative/hermes")
                    || preferred.iter().any(|candidate| candidate.as_path() == p)
            })
        };
        assert_eq!(select(&[&first, &second, &local, &brew]), Some(first));
        assert_eq!(select(&[&second, &local, &brew]), Some(second));
        assert_eq!(select(&[&local, &brew]), Some(local));
        assert_eq!(select(&[&brew]).as_ref(), Some(&brew));
        assert_eq!(select(&[]), None);
    }
}
