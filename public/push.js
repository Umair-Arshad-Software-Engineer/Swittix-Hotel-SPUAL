// Notifications in the browser, also when the app is closed. Used by lib/services/web_push_web.dart.
(() => {
  const OFF = 'spaul-notifications-off'; // set when someone turns them off here
  const isApple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isInstalled = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const remember = (off) => { try { off ? localStorage.setItem(OFF, '1') : localStorage.removeItem(OFF); } catch (_) { /* private window */ } };
  const isOff = () => { try { return localStorage.getItem(OFF) === '1'; } catch (_) { return false; } };

  // Its own scope keeps it apart from the worker Flutter may use
  const worker = async () => {
    const registration = await navigator.serviceWorker.register('push-sw.js', { scope: 'push/' });
    if (registration.active) return registration;
    const starting = registration.installing || registration.waiting;
    await new Promise((done) => {
      if (starting.state === 'activated') done();
      starting.addEventListener('statechange', () => { if (starting.state === 'activated') done(); });
    });
    return registration;
  };
  const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const text = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  window.spaulPush = {
    /** install: an iPhone that must add the app to its Home Screen first */
    state() {
      if (isApple && !isInstalled() && window.isSecureContext) return 'install';
      if (!canPush()) return 'unsupported';
      if (Notification.permission === 'denied') return 'blocked';
      return Notification.permission === 'granted' && !isOff() ? 'on' : 'ask';
    },

    /** Must run directly from a tap, or iPhones refuse to ask */
    async ask() {
      const answer = await Notification.requestPermission();
      if (answer === 'granted') remember(false);
      return answer === 'granted';
    },

    /** This browser's address for notifications, as JSON. Makes one if needed. */
    async subscribe(key) {
      const { pushManager } = await worker();
      let subscription = await pushManager.getSubscription();
      const old = subscription && subscription.options.applicationServerKey;
      if (old && text(old) !== key) { // the server has new keys
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ||= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      return JSON.stringify(subscription);
    },

    /** The address to remove from the server, or '' */
    async address() {
      if (!canPush()) return '';
      const registration = await navigator.serviceWorker.getRegistration('push/');
      const subscription = await registration?.pushManager.getSubscription();
      return subscription?.endpoint || '';
    },

    async turnOff() {
      remember(true);
      const registration = await navigator.serviceWorker.getRegistration('push/');
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
    },

    /** Calls back with 'received', or 'opened' and what the notification was about */
    listen(callback) {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.addEventListener('message', ({ data }) => { if (data?.spaul) callback(data.spaul, data.type || ''); });
        navigator.serviceWorker.startMessages();
      }
      const url = new URL(location.href);
      const type = url.searchParams.get('alert');
      if (type === null) return;
      url.searchParams.delete('alert');
      history.replaceState(history.state, '', url);
      callback('opened', type);
    },
  };
})();
