/**
 * Loaded in the page head. When the AIIT app on an enrolled computer opened this page, the one-time token leaves the address
 * bar and history at once, and the sign-in card is hidden before the first paint. The page script then signs in with it.
 */
(() => {
  const address = new URL(location.href);
  if (!address.searchParams.has('deviceLaunch')) return;
  const token = address.searchParams.get('deviceLaunch');
  address.searchParams.delete('deviceLaunch');
  history.replaceState(null, '', address.pathname + address.search + address.hash);
  if (!token) return;
  window.AIIT_DEVICE_LAUNCH = token;
  document.documentElement.classList.add('device-launch');
})();
