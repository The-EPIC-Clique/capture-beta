// Opened from an invite link. Remembers who sent it, then opens the app.
// The details sit after the # in the link, which browsers never send to the web host.
// This is its own page so that a phone with an older copy of the app saved still keeps the invite.
const link = new URLSearchParams(location.hash.slice(1));
if (link.get("by") && link.get("for")) {
  localStorage.setItem("epic-invite", JSON.stringify({ by: link.get("by").slice(0, 200), use: link.get("for").slice(0, 200), only: link.get("only") === "faces" ? "faces" : null }));
  if (link.get("k")) localStorage.setItem("epic-lock", link.get("k"));
}
location.replace("./");
