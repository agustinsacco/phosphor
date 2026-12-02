const SIDES = ['top', 'right', 'bottom', 'left'] as const

/**
 * Android's view (PhosphorWebView.kt) pads the WebView by the system bars and display cutout,
 * which also works on WebViews that report env(safe-area-inset-*) as 0. A newer WebView reports
 * the same insets through env() as well, so the shared shell's `--px-safe-*` tokens
 * (client-ui styles/safe-area.css) are zeroed here, or every inset would count twice.
 */
export function leaveInsetsToNative(root: HTMLElement = document.documentElement): void {
  for (const side of SIDES) root.style.setProperty(`--px-safe-${side}`, '0px')
}
