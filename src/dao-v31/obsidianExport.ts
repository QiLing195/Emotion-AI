import type { DaoResponseData, DaoScope } from '../contracts/dao-v31/index.ts';
import type { PersonalDataHub } from './dataHub.ts';
import { integrityHash } from './exactJson.ts';
import type { ConsentedEntity, M1PersistencePort, M1ReadTransaction } from './m1Types.ts';
import type { ReplayEngine } from './replay.ts';
import type { UserUnderstanding } from './userUnderstanding.ts';

type Archive = DaoResponseData<'exportObsidian'>;
type Section = keyof Archive['sections'];
type File = Archive['sections'][Section][number];

function sections(): Record<Section, File[]> {
  return { '00-Inbox': [], '01-Raw': [], '02-Observation': [], '03-Cognitive': [],
    '04-Memory': [], '05-Character': [], '06-Experiment': [] };
}

const byLayer: Record<ConsentedEntity['layer'], Section | undefined> = {
  raw_event: '01-Raw', observation: '02-Observation', pattern: '03-Cognitive', hypothesis: '03-Cognitive',
  memory: '04-Memory', insight: '03-Cognitive', profile_item: '03-Cognitive',
  role_context: undefined, role_observation: '05-Character',
};

/** Keep user-supplied Markdown, wiki links and HTML inert inside a sufficiently long fence. */
function markdown(title: string, body: string) {
  const longest = [...body.matchAll(/~+/gu)].reduce((longest, match) => Math.max(longest, match[0].length), 2);
  const fence = '~'.repeat(longest + 1);
  return '# ' + title + '\n\n' + fence + 'text\n' + body + '\n' + fence + '\n';
}

export class ObsidianExport {
  constructor(private readonly store: M1PersistencePort, private readonly hub: PersonalDataHub, private readonly profile: UserUnderstanding,
    private readonly replay: ReplayEngine, private readonly now = Date.now) {}

  async #build(tx: M1ReadTransaction, sensitive: boolean) {
    const result = sections();
    const { entities: visible } = await this.hub.visible(tx);
    const all = tx.entities();
    const hidden = new Set<string>();
    const time = this.now();
    for (const row of all) {
      const detail = row.body.hypothesis;
      const expired = detail && typeof detail === 'object' && 'expiresAt' in detail
        && typeof detail.expiresAt === 'string' && Date.parse(detail.expiresAt) <= time;
      if (expired || (!sensitive && ['Sensitive', 'HighlySensitive'].includes(row.use.sensitivity))) {
        for (const dependent of tx.descendants(row.ref.entityId)) hidden.add(dependent);
      }
    }
    const profiles = new Map((await this.profile.view(tx)).items.map((item) => [item.itemId, item]));
    for (const row of all) {
      const id = row.ref.entityId;
      if (!visible.has(id) || hidden.has(id) || tx.tombstone(id)) continue;
      const section = byLayer[row.layer];
      if (!section) continue;
      const item = profiles.get(id);
      let content: string | undefined;
      if (row.layer === 'profile_item') content = item?.summary;
      else if (row.layer === 'raw_event') content = JSON.stringify(row.body, null, 2);
      else if (row.layer === 'role_observation' && typeof row.body.signal === 'string') content = row.body.signal;
      else if (typeof row.body.summary === 'string') content = row.body.summary;
      if (content === undefined) continue;
      result[section].push({ filename: row.layer + '-' + integrityHash(id).slice(0, 20) + '.md',
        markdown: markdown(row.layer + ' / ' + row.occurredAt.slice(0, 10), content) });
    }
    for (const promotion of tx.promotions()) {
      result['06-Experiment'].push({ filename: 'release-' + promotion.snapshot.experimentId + '.md',
        markdown: markdown('Approved experiment configuration', JSON.stringify({
          experimentId: promotion.snapshot.experimentId, policy: promotion.policy, promotedAt: promotion.promotedAt,
        }, null, 2)) });
    }
    return result;
  }
  async export(scope: DaoScope, includeSensitiveRaw: boolean): Promise<{ data: Archive; version: number }> {
    const experiment = scope.env === 'exp' ? await this.store.read(scope, (tx) => tx.experiment()) : null;
    if (experiment) {
      return this.store.read(experiment.snapshot.sourceScope, async (tx) => {
        const capture = await this.replay.capture(tx, experiment.snapshot.sourceSequence);
        this.replay.assertSnapshot(capture, experiment);
        const result = sections();
        result['00-Inbox'].push({ filename: 'index.md', markdown: '# Isolated experiment export\n\nThe frozen experiment is represented by its filtered manifest.\n' });
        result['06-Experiment'].push({ filename: 'snapshot.md', markdown: markdown('Experiment manifest', JSON.stringify({
          id: experiment.snapshot.experimentId, sequence: capture.sequence, ...experiment.projection,
        }, null, 2)) });
        return { data: { generatedAt: new Date(this.now()).toISOString(), sections: result }, version: experiment.sourceConsentVersion };
      });
    }
    return this.store.read(scope, async (tx) => {
      const result = await this.#build(tx, includeSensitiveRaw);
      const overview = Object.entries(result).map(([section, files]) => section + ': ' + files.length).join('\n');
      result['00-Inbox'].push({ filename: 'index.md', markdown: markdown('Personal knowledge export', overview) });
      return { data: { generatedAt: new Date(this.now()).toISOString(), sections: result }, version: await tx.getConsentVersion() };
    });
  }
}
