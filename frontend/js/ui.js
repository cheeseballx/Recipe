// Kleine Bausteine, die überall gebraucht werden.
// React kommt als globale Variable aus vendor/ (kein Build-Schritt, kein JSX).

export const { useState, useEffect, useRef, useCallback, Fragment } = React;

/** h('div', { className: 'x' }, kind1, kind2) = React.createElement */
export const h = React.createElement;

/** Navigation über den Hash, z. B. go('/rezept/3') → #/rezept/3 */
export const go = (path) => { location.hash = path; };
export const link = (path) => `#${path}`;

/** Minuten lesbar: 90 → "1 Std. 30 Min." */
export function minutes(m) {
  if (m == null) return null;
  const hours = Math.floor(m / 60);
  const rest = m % 60;
  if (!hours) return `${rest} Min.`;
  return rest ? `${hours} Std. ${rest} Min.` : `${hours} Std.`;
}

/**
 * Schnelle Zeit: Gesamtzeit minus Vorbereitung (wenn alles vorab vorbereitet ist).
 * null, wenn es keine Gesamtzeit oder keine Vorbereitungszeit gibt.
 */
export function quickMinutes(total, prep) {
  if (total == null || !prep) return null;
  return Math.max(0, total - prep);
}

/** Menge lesbar: 0.5 → "0,5" */
export const amount = (n) => (n == null ? '' : String(n).replace('.', ','));

/** Eingabe "0,5" → 0.5, leer → null */
export function parseAmount(text) {
  const t = String(text ?? '').trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/** Ganze Zahl aus einem Eingabefeld, leer → null */
export function parseInteger(text) {
  const t = String(text ?? '').trim();
  return t === '' ? null : Number(t);
}

/** Lädt Daten beim Start und bei Änderung von deps; reload() lädt neu. */
export function useLoad(fn, deps) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => alive && setState({ loading: false, data, error: null }),
      (error) => alive && setState({ loading: false, data: null, error }),
    );
    return () => { alive = false; };
  }, [...deps, tick]);
  return { ...state, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/** Führt eine Aktion aus, merkt sich "läuft" und den letzten Fehler. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = useCallback(async (fn) => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

export function ErrorBox({ error, onClose }) {
  if (!error) return null;
  const details = error.details ?? [];
  return h('div', { className: 'error', role: 'alert' },
    h('div', { className: 'error-head' },
      h('strong', null, error.message),
      onClose && h('button', { type: 'button', className: 'link', onClick: onClose, 'aria-label': 'Meldung schließen' }, '×')),
    details.length > 0 && h('ul', null, details.map((d, i) => h('li', { key: i }, h('code', null, d.field), ' ', d.message))));
}

export function Loading({ text = 'Lade …' }) {
  return h('p', { className: 'muted loading' }, text);
}

/** Textfeld mit Beschriftung */
export function Field({ label, hint, children }) {
  return h('label', { className: 'field' },
    h('span', { className: 'field-label' }, label),
    children,
    hint && h('span', { className: 'field-hint' }, hint));
}

/** Kleine Knöpfe zum Verschieben in einer Liste */
export function MoveButtons({ index, count, onMove, disabled }) {
  return h(Fragment, null,
    h('button', { type: 'button', className: 'icon', title: 'Nach oben', 'aria-label': 'Nach oben', disabled: disabled || index === 0, onClick: () => onMove(index) }, '↑'),
    h('button', { type: 'button', className: 'icon', title: 'Nach unten', 'aria-label': 'Nach unten', disabled: disabled || index === count - 1, onClick: () => onMove(index + 2) }, '↓'));
}
