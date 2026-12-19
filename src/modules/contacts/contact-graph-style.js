// Shared world-space sizes and paint intensities for the overview and manual canvases.
export const avatarRadius = 5;
export const maxScale = 8;
export const hoveredBackground = 0.43;
export const hoverLight = 0.65;
export const edgeOpacity = 0.29;
export const dotOpacity = 0.88;

export function graphDotRadius(degree) {
  return 2.4 + Math.sqrt(Math.max(1, degree || 1)) * 1.35;
}
