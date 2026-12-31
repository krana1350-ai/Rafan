"use strict";

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error) => {
      console.error("Rafan offline support registration failed:", error);
    });
  });
}

let installPrompt = null;
const installButton = document.createElement("button");
installButton.type = "button";
installButton.textContent = "Rafan install করুন";
installButton.hidden = true;
installButton.style.margin = "8px";

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  installButton.hidden = false;
  document.querySelector("header")?.append(installButton);
});

installButton.addEventListener("click", async () => {
  if (!installPrompt) return;
  installButton.disabled = true;
  try {
    await installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    installButton.hidden = true;
  } finally {
    installButton.disabled = false;
  }
});
