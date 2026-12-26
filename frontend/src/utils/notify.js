const COLORS = {
  success: { background: '#d4edda', color: '#155724', border: '#c3e6cb', duration: 4000 },
  error: { background: '#f8d7da', color: '#721c24', border: '#f5c6cb', duration: 8000 },
};

/** Show a message in the top right corner for a few seconds. */
export const notify = (message, type = 'success') => {
  const { background, color, border, duration } = COLORS[type];
  const notification = document.createElement('div');
  notification.textContent = message;
  notification.setAttribute('role', type === 'error' ? 'alert' : 'status');
  Object.assign(notification.style, {
    position: 'fixed',
    top: '20px',
    right: '20px',
    maxWidth: '400px',
    padding: '10px 20px',
    backgroundColor: background,
    color,
    border: `1px solid ${border}`,
    borderRadius: '4px',
    boxShadow: '0 2px 10px rgba(0,0,0,0.1)',
    zIndex: '1100', // above modals
  });
  document.body.appendChild(notification);
  setTimeout(() => notification.remove(), duration);
};

/** Show what went wrong with an API request. */
export const notifyError = (error, fallback) => {
  console.error(fallback, error);
  notify(error.response?.data?.error || fallback, 'error');
};
