// Keep old verification bookmarks usable after the password-only login update.
const service = window.SaradhaAPI;
window.location.replace(service.signedInAccount('admin') ? '/admin/' : '/admin/login/');
