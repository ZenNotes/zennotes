/**
 * What a finished Cloud sign-in hands back to the app: the one-time code and
 * the state it was started with.
 *
 * It arrives two ways, a `zennotes://auth` link the desktop app parses and the
 * loopback page in `./cloud-auth-loopback`, and both feed `CloudAuthManager`.
 * The shape lives here, with the code that completes a sign-in, so this
 * package needs nothing from the app that hosts it.
 */
export interface CloudAuthDeepLinkRequest {
  code: string
  state: string
}
