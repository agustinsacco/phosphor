import type { GhRepoPullRequests } from '@phosphor/shared/models'

/** A lane whose long title shares the phone header with its PR pill (and, once mentioned, Slack). */
export const WIDGET_LANE = 'NFI-T reconnect status keeps the lane header readable on small phones'
export const WIDGET_BRANCH = 'nfi-t/header-widgets'

/** The repository's PR listing: one open PR on the widget lane's branch. */
export function widgetPullRequests(): GhRepoPullRequests {
  return {
    complete: true,
    byBranch: {
      [WIDGET_BRANCH]: {
        number: 21935,
        title: 'Keep the lane header readable',
        state: 'OPEN',
        url: 'https://github.com/example/phosphor/pull/21935',
        checks: null,
      },
    },
  }
}
