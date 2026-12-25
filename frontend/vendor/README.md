# Vendor

Unveränderte Browser-Builds (UMD) aus den npm-Paketen, damit das Frontend ohne Build-Schritt,
ohne npm-Abhängigkeiten und ohne CDN läuft:

| Datei | Paket | Lizenz |
|---|---|---|
| `react.production.min.js` | react@18.3.1 (`umd/`) | MIT, siehe `LICENSE-react.txt` |
| `react-dom.production.min.js` | react-dom@18.3.1 (`umd/`) | MIT, siehe `LICENSE-react.txt` |

React 19 liefert keine UMD-Builds mehr; 18.3.1 ist die letzte Version, die ohne Bundler im Browser läuft.
