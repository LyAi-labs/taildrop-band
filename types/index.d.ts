declare module 'claude-code' {
  interface PluginState {
    'taildrop-band': { niveles: number[]; fase: '' | 'grabando' | 'transcribiendo' | 'pegando'; brillo: number; vivo: string }
  }
}
