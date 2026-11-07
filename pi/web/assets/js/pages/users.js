/* ==========================================================================
   Page: Users — team members and access state.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { S, save } from "../core/state.js";
import { ic, esc, toast } from "../core/ui.js";

function render() {
  return `<div class="card"><div class="card-head"><h2>${ic("users", 18)} Team</h2></div><div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Status</th><th></th></tr></thead><tbody>
  ${S.users.map((u) => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.role)}</td><td class="small">${esc(u.email)}</td><td><span class="pill ${u.active ? "good" : "none"}">${u.active ? "Active" : "Disabled"}</span></td><td style="white-space:nowrap"><button class="btn sm" type="button" data-utog="${u.id}">${u.active ? "Disable" : "Enable"}</button> <button class="btn ghost sm" type="button" data-udel="${u.id}">Remove</button></td></tr>`).join("")}
  </tbody></table></div></div>
  <div class="card"><div class="card-head"><h2>Add user</h2></div><form id="userForm" class="grid g-3" onsubmit="return false">
    <label class="f">Full name <input class="inp" name="name" required></label>
    <label class="f">Email <input class="inp" name="email" type="email"></label>
    <label class="f">Role <select class="inp" name="role"><option>Field operator</option><option>Agronomist</option><option>Admin</option><option>Viewer</option></select></label>
    <div><button class="btn primary" id="addUser" type="button">${ic("plus", 16)} Add user</button></div></form></div>`;
}

function addUser(el, ctx) {
  const form = document.getElementById("userForm");
  if (!form) return;
  const fields = form.elements;
  if (!fields.name.value.trim()) {
    fields.name.focus();
    return;
  }
  S.users.push({
    id: Date.now(),
    name: fields.name.value.trim(),
    email: fields.email.value.trim(),
    role: fields.role.value,
    active: true
  });
  save();
  ctx.render();
  toast("User added");
}

bootPage("users", { render, actions: { addUser } });
