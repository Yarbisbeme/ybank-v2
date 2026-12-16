// On touch screens a control keeps its drawn size but takes taps in an area at least 44 px on each
// side (::before), so a 26-40 px button or text link is still easy to hit with a thumb. With a mouse
// nothing changes. The control itself needs `relative` for the area to centre on it.
export const TOUCH_AREA =
  "pointer-coarse:before:absolute pointer-coarse:before:content-[''] pointer-coarse:before:left-1/2 pointer-coarse:before:top-1/2 pointer-coarse:before:-translate-x-1/2 pointer-coarse:before:-translate-y-1/2 pointer-coarse:before:w-full pointer-coarse:before:min-w-11 pointer-coarse:before:h-full pointer-coarse:before:min-h-11";

// Height only, for controls packed side by side (segments, chips): a wider area would take the
// taps meant for the neighbour.
export const TOUCH_AREA_Y =
  "pointer-coarse:before:absolute pointer-coarse:before:content-[''] pointer-coarse:before:inset-x-0 pointer-coarse:before:top-1/2 pointer-coarse:before:-translate-y-1/2 pointer-coarse:before:h-full pointer-coarse:before:min-h-11";
