/** The last piece: painting after a load, the listeners that live as long as the page, and signing in. */
export const START = `
function render(){
  var ov = DATA.ov;
  el('mode').textContent = ov.mode === 'memory' ? 'In memory (development)' : 'Live database';
  el('mode').className = ov.mode === 'memory' ? 'badge warn' : 'badge good';
  el('tabs').style.display = '';
  selectTab(readAddress(), true);
  el('generated').textContent = 'Read from the server at ' + riyadh(ov.generatedAt || new Date().toISOString()) + '.';
}

/* A link to a screen (href="#review"), a pasted address and Back all arrive
   here: the page does not run again, so the screen has to follow the address. */
function follow(){
  if (!DATA) return;
  var was = DAY.sel, id = readAddress();
  if (id !== currentTab) selectTab(id);
  else if (id === 'days' && DAY.sel !== was) void showDay(DAY.sel);
}
window.addEventListener('hashchange', follow);
window.addEventListener('popstate', follow);
document.addEventListener('keydown', function(e){
  if (e.key === 'Escape' && document.documentElement.classList.contains('menu-open')){ openMenu(false); var b = el('menu'); if (b) b.focus(); }
});
/* Every bar, square and link that stands for a day opens it. */
document.addEventListener('click', function(e){
  var n = e.target && e.target.closest ? e.target.closest('[data-day]') : null;
  if (!n || !el('dash').contains(n)) return;
  if (n.classList.contains('cd')) void showDay(n.getAttribute('data-day'), '.cd[data-day="' + n.getAttribute('data-day') + '"]').then(function(){});
  else openDay(n.getAttribute('data-day'));
});
wireTips();

el('login-form').addEventListener('submit', doLogin);
el('logout').addEventListener('click', function(){ doLogout(); });

init();
`;
