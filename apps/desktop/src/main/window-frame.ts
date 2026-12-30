/**
 * Window options for the frame the system draws around a ZenNotes window.
 *
 * Electron 43 and newer round a frameless window on Linux where the desktop
 * lets the app draw its own frame, which is every Wayland desktop. ZenNotes
 * draws to the edge there: the ring around the panel the keyboard is in is
 * square on Linux (`windowEdgeRingRadius`), and a rounded window cuts its
 * corners off. macOS and Windows round the window themselves, and the ring
 * already follows them, so their default stays.
 */
export function windowFrameOptions(platform: NodeJS.Platform = process.platform): {
  roundedCorners?: false
} {
  return platform === 'linux' ? { roundedCorners: false } : {}
}
