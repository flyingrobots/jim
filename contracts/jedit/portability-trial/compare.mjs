// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

function unimplemented() {
  throw new TypeError('comparison is not implemented');
}
export { unimplemented as compare, unimplemented as singleWinner };
