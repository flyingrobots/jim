// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { corpus, request } from './files.mjs';

const [command, name, length] = process.argv.slice(2);
if (command === 'input') console.log(JSON.stringify(request(corpus(), name, length && Number(length))));
