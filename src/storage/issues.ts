import { z } from 'zod'
import { githubEnv } from './project'
import { safeText } from '../core/engine'

export const providers = ['github', 'jira', 'azure'] as const
export type Tracker = (typeof providers)[number]
export interface Ticket {
  id: string
  title: string
  description: string
  url: string
}
export class TrackerSetup extends Error {}
const clean = (text: string) => safeText(text).trim().slice(0, 10000)
function description(v: unknown, depth = 0): string {
  if (typeof v === 'string') return v
  if (!v || typeof v !== 'object' || depth > 12) return ''
  if ('text' in v && typeof v.text === 'string') return v.text
  return 'content' in v && Array.isArray(v.content)
    ? v.content.map((c) => description(c, depth + 1)).join(' ')
    : ''
}
async function post(url: string, user: string, key: string, body: object) {
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Basic ' + Buffer.from(user + ':' + key).toString('base64'),
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw Error('Tracker unavailable')
  return response.json()
}
const ghList = z.array(
  z.object({ number: z.int().positive(), title: z.string(), body: z.string().nullable() }),
)
const jiraList = z.object({
  issues: z.array(
    z.object({
      key: z.string().regex(/^[A-Z0-9_]+-\d+$/i),
      fields: z.object({ summary: z.string(), description: z.unknown() }),
    }),
  ),
})
const refs = z.object({ workItems: z.array(z.object({ id: z.int().positive() })) })
const azureList = z.object({
  value: z.array(
    z.object({
      id: z.int().positive(),
      fields: z.object({
        'System.Title': z.string(),
        'System.Description': z.string().nullish(),
        'Microsoft.VSTS.Common.AcceptanceCriteria': z.string().nullish(),
      }),
    }),
  ),
})
// Credentials are read only on the local server. Never follow redirects with them.
export async function loadIssues(tracker: Tracker, slug?: string): Promise<Ticket[]> {
  if (tracker === 'github') {
    if (!slug || !/^[-\w]+\/[\w.-]+$/.test(slug) || !Bun.which('gh')) throw new TrackerSetup()
    const child = Bun.spawn(
      [
        'gh',
        'issue',
        'list',
        '--repo',
        'github.com/' + slug,
        '--state',
        'open',
        '--limit',
        '40',
        '--json',
        'number,title,body',
      ],
      {
        env: { ...githubEnv(), GH_PAGER: '' },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'ignore',
        timeout: 18000,
      },
    )
    const data = await new Response(child.stdout).text()
    if (await child.exited) throw Error('GitHub unavailable')
    return ghList.parse(JSON.parse(data)).map((item) => ({
      id: '#' + item.number,
      title: clean(item.title),
      description: clean(item.body ?? ''),
      url: 'https://github.com/' + slug + '/issues/' + item.number,
    }))
  }
  if (tracker === 'jira') {
    const {
      JIRA_SITE: site,
      JIRA_EMAIL: email,
      JIRA_API_TOKEN: token,
      JIRA_PROJECT: project,
    } = process.env
    if (
      !site ||
      !/^https:\/\/[a-z0-9-]+\.atlassian\.net$/i.test(site) ||
      !email ||
      !token ||
      !project ||
      !/^[A-Z][A-Z0-9_]{0,50}$/i.test(project)
    )
      throw new TrackerSetup()
    const data = await post(site + '/rest/api/3/search/jql', email, token, {
      jql: 'project = "' + project + '" AND statusCategory != Done ORDER BY updated DESC',
      fields: ['summary', 'description'],
      maxResults: 40,
    })
    return jiraList.parse(data).issues.map((item) => ({
      id: item.key,
      title: clean(item.fields.summary),
      description: clean(description(item.fields.description)),
      url: site + '/browse/' + item.key,
    }))
  }
  const { AZURE_DEVOPS_ORG: org, AZURE_DEVOPS_PROJECT: project, AZURE_DEVOPS_PAT: token } = process.env
  if (
    !org ||
    !/^[a-z0-9-]+$/i.test(org) ||
    !project ||
    !project.trim() ||
    /[\\/\x00-\x1f]|^\.+$/.test(project) ||
    !token
  )
    throw new TrackerSetup()
  const root = 'https://dev.azure.com/' + org + '/' + encodeURIComponent(project)
  const url = root + '/_apis/wit/'
  const query =
    "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Done', 'Removed') ORDER BY [System.ChangedDate] DESC"
  const ids = refs
    .parse(await post(url + 'wiql?$top=40&api-version=7.1', '', token, { query }))
    .workItems.map((i) => i.id)
  if (!ids.length) return []
  const data = await post(url + 'workitemsbatch?api-version=7.1', '', token, {
    ids,
    fields: ['System.Title', 'System.Description', 'Microsoft.VSTS.Common.AcceptanceCriteria'],
  })
  return azureList.parse(data).value.map(({ id, fields }) => ({
    id: 'AB#' + id,
    title: clean(fields['System.Title'] ?? ''),
    description: clean(
      [fields['System.Description'], fields['Microsoft.VSTS.Common.AcceptanceCriteria']]
        .join('\n')
        .replace(/<[^>]+>/g, ' '),
    ),
    url: root + '/_workitems/edit/' + id,
  }))
}
