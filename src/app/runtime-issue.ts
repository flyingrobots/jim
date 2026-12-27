import type { RuntimeIssueLevel, RuntimeIssueSource } from '@flyingrobots/bijou-tui';

const RUNTIME_ISSUE_LEVEL_ERROR: RuntimeIssueLevel = 'error';
const RUNTIME_ISSUE_LEVEL_WARNING: RuntimeIssueLevel = 'warning';
const RUNTIME_ISSUE_SOURCE_COMMAND: RuntimeIssueSource = 'command';
const RUNTIME_ISSUE_SOURCE_EVENTBUS: RuntimeIssueSource = 'eventbus';
const RUNTIME_ISSUE_SOURCE_RUNTIME: RuntimeIssueSource = 'runtime';

export const RuntimeIssueLevels = Object.freeze({
  Error: RUNTIME_ISSUE_LEVEL_ERROR,
  Warning: RUNTIME_ISSUE_LEVEL_WARNING,
});

export const RuntimeIssueSources = Object.freeze({
  Command: RUNTIME_ISSUE_SOURCE_COMMAND,
  EventBus: RUNTIME_ISSUE_SOURCE_EVENTBUS,
  Runtime: RUNTIME_ISSUE_SOURCE_RUNTIME,
});
