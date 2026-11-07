/* ==========================================================================
   Page: Stock — inventory, minimum levels and adjustments.
   ========================================================================== */

import { bootPage } from "../core/boot.js";
import { S, save } from "../core/state.js";
import { evaluate } from "../core/live.js";
import { ic, esc, toast } from "../core/ui.js";

function render() {
  const lowCount = S.stock.filter((i) => i.qty < i.min).length;

  return `<div class="card"><div class="card-head"><h2>${ic("box", 18)} Inventory</h2><div class="right tiny muted">${lowCount} item(s) below minimum</div></div>
  <div class="tbl-wrap"><table><thead><tr><th>Item</th><th>Category</th><th>Quantity</th><th>Minimum</th><th>Status</th><th>Adjust</th><th></th></tr></thead><tbody>
  ${S.stock.map((i) => {
    const low = i.qty < i.min;
    return `<tr><td><b>${esc(i.name)}</b></td><td class="small">${esc(i.cat)}</td><td class="num">${i.qty} ${esc(i.unit)}</td><td class="num">${i.min} ${esc(i.unit)}</td><td><span class="pill ${low ? "warn" : "good"}">${low ? "Low" : "OK"}</span></td>
    <td style="white-space:nowrap"><button class="btn sm" type="button" data-adj="${i.id}:-1" aria-label="Use 1 ${esc(i.unit)}">${ic("minus", 14)}</button> <button class="btn sm" type="button" data-adj="${i.id}:1" aria-label="Add 1 ${esc(i.unit)}">${ic("plus", 14)}</button> <button class="btn sm" type="button" data-adj="${i.id}:10">+10</button></td>
    <td><button class="btn ghost sm" type="button" data-del="${i.id}">Remove</button></td></tr>`;
  }).join("")}</tbody></table></div></div>
  <div class="card"><div class="card-head"><h2>Add item</h2></div>
  <form id="stockForm" class="grid g-3" onsubmit="return false">
    <label class="f">Name <input class="inp" name="name" required placeholder="e.g. Urea 46-0-0"></label>
    <label class="f">Category <select class="inp" name="cat"><option>Seed</option><option>Fertiliser</option><option>Crop protection</option><option>pH correction</option><option>Equipment</option></select></label>
    <label class="f">Unit <input class="inp" name="unit" value="kg"></label>
    <label class="f">Quantity <input class="inp" name="qty" type="number" min="0" step="any" value="0"></label>
    <label class="f">Minimum <input class="inp" name="min" type="number" min="0" step="any" value="0"></label>
    <div style="display:flex;align-items:flex-end"><button class="btn primary" id="addStock" type="button">${ic("plus", 16)} Add item</button></div>
  </form></div>`;
}

function addStock(el, ctx) {
  const form = document.getElementById("stockForm");
  if (!form) return;
  const fields = form.elements;
  if (!fields.name.value.trim()) {
    fields.name.focus();
    return;
  }
  S.stock.push({
    id: Date.now(),
    name: fields.name.value.trim(),
    cat: fields.cat.value,
    unit: fields.unit.value.trim() || "unit",
    qty: +fields.qty.value || 0,
    min: +fields.min.value || 0
  });
  evaluate();
  save();
  ctx.render();
  toast("Item added");
}

bootPage("stock", { render, actions: { addStock } });
