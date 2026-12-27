// SPDX-License-Identifier: Apache-2.0
import { parseArgs } from 'node:util';
import { lstatSync, readFileSync, renameSync, chmodSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from './changelog_git.mts';
import { candidate, history } from './changelog_history.mts';
import { parseFragment, renderEntry, formatRelease, insertRelease } from './changelog_markdown.mts';

const output = 'CHANGELOG.md';
const usage = 2;
const stringOption: {type:'string'} = {type:'string'};
const flag: {type:'boolean'} = {type:'boolean'};

function write(section: string) {
  const info = lstatSync(output);
  if (!info.isFile()) throw Error('expected a regular CHANGELOG.md');
  const original = new TextDecoder('utf-8',{ fatal:true, ignoreBOM:true }).decode(readFileSync(output));
  const result = insertRelease(original,section);
  if (original === result) return;
  const temporary = output + '.' + randomUUID();
  writeFileSync(temporary,result,{flag:'wx',mode:0o600});
  try {
    chmodSync(temporary,info.mode & 0o777);
    renameSync(temporary,output);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

function check(args: string[]) {
  const { values } = parseArgs({args, options:{
    base:stringOption, candidate:stringOption, pr:stringOption, 'head-ref':stringOption, 'same-repo':flag, bootstrap:flag,
  }});
  const {base,candidate:head,pr,'head-ref':ref} = values;
  if (base === undefined || head === undefined || pr === undefined || ref === undefined) throw Error('missing check arguments');
  return () => {
    if (!/^[1-9][0-9]*$/.test(pr)) throw Error('invalid PR number');
    const record = candidate(base,head,pr,Boolean(values['same-repo'] && ref.startsWith('release/')),Boolean(values.bootstrap));
    parseFragment(record.text);
    console.log(json({ commit:record.commit, path:record.path, blob:record.blob, pr:record.pr }));
  };
}

// Match the compact, ASCII-escaped offline report including spaces between fields.
function json(value: object) {
  if (!('rawJSON' in JSON) || typeof JSON.rawJSON !== 'function') throw Error('Node 22.23.1 or later required');
  const raw = JSON.rawJSON;
  const encoded = JSON.stringify(value, (_,field) => typeof field === 'bigint' ? raw(String(field)) : field);
  return encoded.replace(/"(?:[^"\\]|\\.)*"|[:,]/gs, token => token.startsWith('"')
    ? token.replace(/[\x7f-\uffff]/g,char => '\\u' + char.charCodeAt(0).toString(16).padStart(4,'0'))
    : token + ' ');
}

function weekDate(year: string, week: string, day = '1') {
  // ISO week one contains January 4. Its Thursday identifies the week year.
  const date = new Date(year + '-01-04T00:00:00Z');
  const days = 7;
  const thursday = 4;
  const sunday = days;
  const offset = (Number(week)-1)*days + thursday - (date.getUTCDay() || sunday);
  date.setUTCDate(date.getUTCDate() + offset);
  if (date.getUTCFullYear() !== Number(year) || !Number(year)) throw Error('invalid week date');
  date.setUTCDate(date.getUTCDate() + Number(day) - thursday);
  return date.toISOString().split('T')[0];
}

function isoDate(raw: string) {
  const week = /^(\d{4})(-?)W(\d{2})(?:\2([1-7]))?$/.exec(raw);
  if (week) raw = weekDate(week[1],week[3],week[4]);
  const date = raw.replace(/^(\d{4})(\d\d)(\d\d)$/,'$1-$2-$3');
  const parsed = new Date(date);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date.startsWith('0000') || !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().split('T')[0] !== date) throw Error('invalid release date');
  return date;
}

function release(args: string[]) {
  const { values, positionals } = parseArgs({args, allowPositionals:true, options:{
    cutover:stringOption, archive:stringOption, date:stringOption, write:flag,
  }});
  const {cutover, archive} = values;
  const [start,end,version,extra] = positionals;
  if (cutover === undefined || version === undefined || extra !== undefined) throw Error('expected FROM TO VERSION --cutover SHA');
  return () => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9.+-]*$/.test(version)) throw Error('invalid release version');
    const date = isoDate(values.date ?? new Date().toISOString().split('T')[0]);
    const from = resolve(start);
    const to = resolve(end);
    const entries: string[] = [];
    const coverage = history(from,to,cutover,archive).map(item => {
      const {approval,blob,commit,path,pr,provenance} = item;
      const {kind:disposition,text} = parseFragment(item.text);
      if (disposition === 'entry') entries.push(...renderEntry(pr,text,provenance === 'corroborated_recovery'));
      return {approval,blob,commit,disposition,path,pr,provenance,reason:disposition === 'none' ? text : null};
    });
    const report = json({archive:archive ?? null, attribution:'unverified offline', coverage, cutover,date,from,to,version});
    const section = formatRelease(version,date,entries);
    if (values.write) write(section);
    else process.stdout.write(section);
    console.error(report);
  };
}

function main([command,...args]: string[]) {
  let status = usage;
  try {
    const run = command === 'check' ? check(args) : command === 'release' ? release(args) : null;
    if (!run) throw Error('expected check or release');
    status = 1;
    run();
  } catch (error) {
    console.error(json({ error:error instanceof Error ? error.message : String(error) }));
    process.exitCode = status;
  }
}

main(process.argv.slice(2));
