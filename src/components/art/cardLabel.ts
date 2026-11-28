import type { ArtPiece } from "../../data/art";

// The front card of the carousel, and the caption on it. Shared by the
// carousel (which draws the caption into a texture) and the focused view
// (which shows the very same drawing for the instant a card is lifting out or
// landing back, so the caption never jumps).

export const FOCUSED_WIDTH = 350;
export const FOCUSED_HEIGHT = 263; // 4:3 aspect
export const CARD_CORNER = 12;

export const NAME_FONT = '600 14px "Open Sans", sans-serif';
export const DATE_FONT = '400 12px "Open Sans", sans-serif';

/**
 * The focused card's caption as a picture the size of the card: date and name
 * in its bottom-left corner, over a scrim that darkens the foot of the image.
 * The renderer lays it over the card, so it rounds and fades with it.
 */
export function drawLabel(piece: ArtPiece, dpr: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(FOCUSED_WIDTH * dpr);
  canvas.height = Math.round(FOCUSED_HEIGHT * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(dpr, dpr);

  const scrim = ctx.createLinearGradient(0, FOCUSED_HEIGHT, 0, 0);
  scrim.addColorStop(0, "rgba(0, 0, 0, 0.7)");
  scrim.addColorStop(0.5, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, FOCUSED_WIDTH, FOCUSED_HEIGHT);

  const pad = 16;
  const room = FOCUSED_WIDTH - pad * 2;
  ctx.textBaseline = "alphabetic";
  ctx.font = NAME_FONT;
  let name = piece.featured ? `${piece.name} *` : piece.name;
  if (ctx.measureText(name).width > room) {
    while (name.length > 1 && ctx.measureText(`${name}…`).width > room) {
      name = name.slice(0, -1).trimEnd();
    }
    name = `${name}…`;
  }
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.fillText(name, pad, FOCUSED_HEIGHT - 21);
  ctx.font = DATE_FONT;
  ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
  ctx.fillText(piece.date, pad, FOCUSED_HEIGHT - 40);
  return canvas;
}

