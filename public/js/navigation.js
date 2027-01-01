const toggle = document.querySelector('.menu-button');
const navigation = document.querySelector('#primary');
const compact = window.matchMedia('(max-width: 850px)');

function setMenu(expanded) {
  toggle.hidden = !compact.matches;
  toggle.setAttribute('aria-expanded', String(expanded));
  navigation.hidden = compact.matches && !expanded;
}

setMenu(false);
compact.addEventListener('change', () => setMenu(false));
toggle.addEventListener('click', () => setMenu(navigation.hidden));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && compact.matches && !navigation.hidden) {
    setMenu(false);
    toggle.focus();
  }
});
document.addEventListener('click', event => {
  if (!toggle.contains(event.target)) setMenu(false);
});
