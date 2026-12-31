const fs = require("node:fs");
const filename = "script.js";
let source = fs.readFileSync(filename).toString("latin1").replace(/\r\n/g, "\n");
const replacements = [
  [
    '      const max = Number((get(K.w)?.[getSession()?.name] || {}).walletBalance || 0);\n      if (!Number.isFinite(amount) || amount <= 0 || amount > max) return toast(`Enter an amount up to ${money(max)}.`);',
    '      const wallet = get(K.w)?.[getSession()?.name] || {};\n      const mode = String(form.elements.namedItem("mode").value || "Cash");\n      const max = Number(mode === "Cash" ? wallet.cashBalance || 0 : wallet.onlineBalance || 0);\n      if (!Number.isFinite(amount) || amount <= 0 || amount > max) return toast(`Enter an amount up to ${money(max)} in ${mode}.`);'
  ],
  [
    'body: JSON.stringify({ toAc: Number(form.elements.namedItem("toAc").value), amount, mode: form.elements.namedItem("mode").value, remark: form.elements.namedItem("remark").value })',
    'body: JSON.stringify({ toAc: Number(form.elements.namedItem("toAc").value), amount, mode, remark: form.elements.namedItem("remark").value })'
  ],
  [
    '<td>${money(emi + penalty)}</td><td>${esc(receipt.received_by_name || "-")}</td></tr>`;',
    '<td>${money(emi + penalty)}</td><td>${esc(receipt.payment_mode || "Cash")}</td><td>${esc(receipt.received_by_name || "-")}</td></tr>`;'
  ],
  [
    '["Date", "Customer", "Loan ID", "EMI", "Penalty", "Received", "Collected By"]',
    '["Date", "Customer", "Loan ID", "EMI", "Penalty", "Received", "Mode", "Collected By"]'
  ],
  [
    '</strong>${isAdminUser() ? `<button class="btn" type="button" onclick="addAdminWalletAmount()"',
    '</strong><small>${money(Number(w[session.name]?.cashBalance || 0))} Cash | ${money(Number(w[session.name]?.onlineBalance || 0))} Online</small>${isAdminUser() ? `<button class="btn" type="button" onclick="addAdminWalletAmount()"'
  ]
];
for (const [before, after] of replacements) {
  if (!source.includes(before)) throw new Error(`Missing expected script.js text: ${before.slice(0, 90)}`);
  source = source.replace(before, after);
}
fs.writeFileSync(filename, Buffer.from(source.replace(/\n/g, "\r\n"), "latin1"));
