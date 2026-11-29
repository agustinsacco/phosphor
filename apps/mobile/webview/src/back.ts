type BackPage = Pick<Window, 'history' | 'location' | 'dispatchEvent'> & {
  navigation?: { canGoBack: boolean }
}

/**
 * Android Back: what Escape would close goes first, then history. At Home with
 * nothing to go back to it answers false, and Android leaves the app.
 */
export function realmBack(dismissTopLayer: () => boolean, page: BackPage = window): boolean {
  if (dismissTopLayer()) return true
  // The Navigation API knows this document's entries; without it, any history counts.
  const canGoBack = page.navigation ? page.navigation.canGoBack : page.history.length > 1
  if (canGoBack) {
    page.history.back()
    return true
  }
  if (page.location.pathname === '/') return false
  // A deep-linked first document has no entry behind it: Back lands on Home.
  page.history.replaceState(null, '', '/')
  page.dispatchEvent(new PopStateEvent('popstate'))
  return true
}
