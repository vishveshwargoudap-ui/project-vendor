const showPassword = document.getElementById('show-password');
const password = document.getElementById('password');
showPassword.hidden = false;
showPassword.addEventListener('click', () => {
  const show = password.type === 'password';
  password.type = show ? 'text' : 'password';
  showPassword.textContent = show ? 'Hide' : 'Show';
});
