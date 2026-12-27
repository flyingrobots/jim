/**
 * Opens a URL on the platform Jim runs on. A platform that cannot open one
 * (a terminal) provides none, and Jim shows the URL instead.
 */
export interface PlatformLinkOpenerPort {
  open(url: string): void;
}
