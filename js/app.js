// Entry point. Order matters: the data bundle installs its fetch() shim first,
// then the sign-in gate, then the dashboard boots for signed-in team members.
import './bundle.js';
import { Auth, startAuth, signOut } from './auth.js';
import { boot } from './main.js';
import { startActivity } from './activity.js';
import { P, dirty, watchProjects } from './projects.js';

await startAuth();
startActivity(addSignOut());
watchProjects();
boot();

// Header: who is signed in, and a Sign out button on every tab
function addSignOut() {
  const box = document.createElement('div'); box.className = 'who';
  const name = document.createElement('span'); name.textContent = Auth.user.email; name.title = 'Signed in as ' + Auth.user.email;
  const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Sign out';
  btn.onclick = () => {
    if (dirty() && !confirm('You have unsaved project changes. Sign out anyway?')) return;
    P.active = null; btn.disabled = true; btn.textContent = 'Signing out…'; signOut();
  };
  box.append(name, btn);
  document.getElementById('projBar').before(box);
  return box;
}
