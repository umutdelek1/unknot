// Shared SVG filter for the stamp's worn ink edge (DESIGN §7.4): feTurbulence + feDisplacementMap, scale 2.
// Rendered once in the root layout; Stamp references it as url(#unknot-ink-wear).
export const INK_WEAR_FILTER = "url(#unknot-ink-wear)";

export function InkDefs() {
  return (
    <svg width="0" height="0" aria-hidden="true" focusable="false" style={{ position: "absolute" }}>
      <defs>
        <filter id="unknot-ink-wear" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="2" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  );
}
