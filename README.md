# taildrop-band

A Claude Code plugin (mod) that bridges your **Windows PC** (or **Android/Termux** phone) with a **remote Claude Code session over SSH**.

- **Alt+V** (`/pegar`): fetch whatever is in your PC clipboard (files, text, or screenshots) and insert it into the Claude Code prompt — or fetch the latest screenshot from your Android phone.
- **Alt+R** (`/grabar` on mobile): record a voice note from your PC/phone microphone with a **live waveform** above the prompt, transcribe it using **your own transcriber command** (Whisper, cloud API, etc.), and insert the text into the prompt.
- **`/taildrop` & `/voz`**: pull files or voice notes sent via Tailscale Taildrop.
- **`/origen <device>|movil|auto`**: switch active source device dynamically via Tailscale.
- **Optional `C:\...` auto-fetch**: automatically download Windows file paths pasted into your prompt.

## Install

### 1. Install the Claude Code plugin

Inside Claude Code:

```text
/plugin marketplace add LyAi-labs/taildrop-band
/plugin install taildrop-band@lyai-taildrop-band
```

Or load a local checkout via `CLAUDE_CODE_PLUGIN_DIRS=/path/to/taildrop-band`.

### 2. Install the helper scripts on the Linux server

```sh
install -m 755 scripts/lyai-pegar scripts/lyai-voz scripts/lyai-voz-vivo scripts/lyai-voz-dir scripts/lyai-equipo scripts/movil-bridge ~/.local/bin/
mkdir -p -m 700 ~/.config/lyai
cp scripts/bridge.conf.example ~/.config/lyai/bridge.conf
chmod 600 ~/.config/lyai/bridge.conf
```

Edit `~/.config/lyai/bridge.conf` to set `LYAI_SSH_KEY` and `LYAI_TRANSCRIBER` (any executable that takes an audio path and prints text to stdout). Register your Windows user for Tailscale auto-detection:

```sh
~/.local/bin/lyai-equipo alta <tailscale-hostname> <windows-username>
```

### 3. Setup on the Windows PC

Requires OpenSSH Server running, your server's SSH public key in `authorized_keys`, and `ffmpeg` on `PATH` (for voice):

```powershell
iwr https://raw.githubusercontent.com/LyAi-labs/taildrop-band/main/windows/lyai-clip.ps1 -OutFile $env:USERPROFILE\lyai-clip.ps1
iwr https://raw.githubusercontent.com/LyAi-labs/taildrop-band/main/windows/lyai-voz.ps1  -OutFile $env:USERPROFILE\lyai-voz.ps1

schtasks /create /f /tn LyAiClip /sc once /st 23:59 /sd 01/01/2030 /it /tr "C:\Windows\System32\conhost.exe --headless powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File $env:USERPROFILE\lyai-clip.ps1"
schtasks /create /f /tn LyAiVoz  /sc once /st 23:59 /sd 01/01/2030 /it /tr "C:\Windows\System32\conhost.exe --headless powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File $env:USERPROFILE\lyai-voz.ps1"
```

Interactive tasks (`/it`) are required so the scripts can access the logged-on desktop clipboard and microphone. They never run on a schedule; the server triggers them via `schtasks /run`. If your corporate AV/EDR flags `-ExecutionPolicy Bypass`, sign the local scripts or use `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` and omit `-ExecutionPolicy Bypass`.

### 4. Configure plugin options (`/config`)

Set `sshHost`, `sshUser`, `sshKey`, `windowsHome`, `transcriber`, and optionally `deviceCommand` (e.g. `~/.local/bin/lyai-equipo`) and `helpersDir` (`~/.local/bin`) in the plugin settings.

## Security

- Every configuration value that reaches SSH or `cmd.exe` (host, user, task name, Windows folder, port) is allowlist-validated and `--` is passed before SSH/SFTP/SCP destinations (prevents CWE-78 / CWE-88).
- Temporary and runtime state files live in a private `0700` directory (`$XDG_RUNTIME_DIR/lyai-voz` or `~/.cache/lyai-voz`), never in a shared `/tmp` (CWE-377).
- Remote filenames (`lyai-voz-seg*.wav`, clipboard paths, phone screenshots) are strictly validated against path traversal before transfer.
- Text coming from the PC or phone is stripped of terminal control/escape sequences before insertion into the prompt.
- `~/.config/lyai/bridge.conf` is parsed as plain `KEY=VALUE` (never `source`d) and only loaded if owned by the current user and not a symlink.
- Optional `sudo -n` calls (`tailscale file get` for `/taildrop` and `journalctl -u ssh` in `lyai-equipo`) are strictly non-interactive (`-n` never prompts for a password and gracefully falls back if you have not configured sudoers).

Found a vulnerability? Report it privately via the **Security** tab.

## Limitations

- UI messages and toasts are currently in Spanish (English PRs welcome).
- One voice recording at a time, up to 5 minutes.

## License

MIT. Independent community project, not affiliated with Anthropic, Microsoft, Google, or Tailscale.
