const PRO_KEY = 'ar_measure_pro';
// Paste your real Stripe or Lemon Squeezy $3.99/mo checkout link here later:
const CHECKOUT_URL = '';

export function isPro() {
  return localStorage.getItem(PRO_KEY) === 'true';
}

export function openPaywall() {
  document.getElementById('paywall').style.display = 'flex';
}

export function closePaywall() {
  document.getElementById('paywall').style.display = 'none';
}

export function initPaywall(onStatusChange) {
  const modal = document.getElementById('paywall');
  const subBtn = document.getElementById('pw-subscribe');
  const unlockBtn = document.getElementById('pw-unlock');
  const closeBtn = document.getElementById('pw-close');
  const keyInput = document.getElementById('pw-key');
  const msg = document.getElementById('pw-msg');

  modal.addEventListener('beforexrselect', (e) => e.preventDefault());

  subBtn.addEventListener('click', () => {
    if (CHECKOUT_URL) {
      window.open(CHECKOUT_URL, '_blank');
    } else {
      msg.textContent = 'Checkout link not connected yet. Enter PRO-TEST below to test Pro.';
    }
  });

  unlockBtn.addEventListener('click', () => {
    const code = keyInput.value.trim().toUpperCase();
    // Temporary test code until wired to Lemon Squeezy / Stripe backend:
    if (code === 'PRO-TEST') {
      localStorage.setItem(PRO_KEY, 'true');
      keyInput.value = '';
      msg.textContent = '';
      closePaywall();
      onStatusChange();
    } else {
      msg.textContent = 'Invalid key. Use PRO-TEST to preview Pro mode.';
    }
  });

  closeBtn.addEventListener('click', closePaywall);
}
