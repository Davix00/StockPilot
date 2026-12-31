import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMessages } from '../../i18n/index.ts'
import { useUpdateParams } from '../../shell/scope.ts'
import { classes } from '../../table/columns.ts'
import { dateTime, signed } from '../../ui/format.ts'
import { Bone, LoadingStatus } from '../../ui/Skeleton.tsx'
import { ProblemView } from '../../ui/states.tsx'
import { findingText } from './Findings.tsx'
import { useSimulation } from './queries.ts'
import { attackedRecord, blockViews, checks, shortHash, type BlockView, type RecordView } from './simulation.ts'
import { attacks, type Attack, type SimulatedRecord, type Simulation } from './types.ts'

/** Attacks a copy that lives only in the memory of the API, and draws what the real verification says of it. */
export function Simulator() {
  const t = useMessages().integrity.simulator
  const [params] = useSearchParams()
  const updateParams = useUpdateParams()
  const attack = attacks.find((name) => name === params.get('attack')) ?? null
  const [chosen, setChosen] = useState<Attack>(attack ?? 'ChangeQuantity')
  const simulation = useSimulation(attack)
  const result = useRef<HTMLDivElement>(null)
  const asked = useRef(false)
  const { data, isPlaceholderData, dataUpdatedAt } = simulation
  const waiting = simulation.isFetching && (!data || isPlaceholderData)

  // Whoever pressed the button is taken to the result, which on a phone is under the attacks.
  useEffect(() => {
    if (!asked.current || !data || isPlaceholderData) return
    asked.current = false
    result.current?.focus({ preventScroll: true })
    result.current?.scrollIntoView?.({ block: 'start' })
  }, [data, isPlaceholderData, dataUpdatedAt])

  const run = () => {
    asked.current = true
    if (chosen === attack) void simulation.refetch()
    else updateParams({ attack: chosen }, { replace: true })
  }

  return (
    <section className="panel simulator" aria-labelledby="simulator-title">
      <h2 id="simulator-title">
        {t.title} <span className="status-tag simulation-tag">{t.tag}</span>
      </h2>
      <p>{t.intro}</p>
      <fieldset className="attacks">
        <legend>{t.choose}</legend>
        {attacks.map((name) => (
          <label key={name}>
            <input type="radio" name="attack" checked={chosen === name} onChange={() => setChosen(name)} />
            <span>
              <strong>{t.attacks[name].name}</strong>
              <span className="muted">{t.attacks[name].what}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div>
        <button type="button" className="primary" disabled={waiting} onClick={run}>
          {waiting ? t.running : t.run}
        </button>
      </div>
      {simulation.error ? (
        <ProblemView error={simulation.error} onRetry={simulation.refetch} />
      ) : (
        attack && (
          <div className={classes('simulation', isPlaceholderData && 'stale')} ref={result} tabIndex={-1} role="group" aria-label={t.resultOf(t.attacks[data?.attack ?? attack].name)} aria-busy={waiting}>
            {data ? <Result simulation={data} /> : <ResultBones />}
          </div>
        )
      )}
    </section>
  )
}

function ResultBones() {
  const t = useMessages().integrity.simulator
  return (
    <>
      <LoadingStatus label={t.running} />
      <div className="chain">
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="sim-block">
            <Bone w={8} />
            <Bone w="100%" />
            <Bone w="100%" />
            <Bone w="100%" />
          </div>
        ))}
      </div>
    </>
  )
}

function Result({ simulation }: { simulation: Simulation }) {
  const texts = useMessages().integrity
  const t = texts.simulator
  const { attack, after, receiptBlock } = simulation
  const { problems } = after.verification
  const blocks = blockViews(simulation)
  const record = attackedRecord(blocks)
  const removed = blocks.filter((block) => !block.after).map((block) => block.before.blockNumber)
  const detected = problems.length > 0
  return (
    <>
      <p className="simulation-note">{t.note}</p>
      <ol className="steps">
        <li>
          <h3>
            <span>{t.steps.attack}</span>
          </h3>
          <p>{t.attacks[attack].step}</p>
          {record ? <BeforeAfter record={record} /> : <p className="removed-note">{t.removed(removed, blocks.filter((block) => !block.after).reduce((sum, block) => sum + block.records.length, 0))}</p>}
        </li>
        <li>
          <h3>
            <span>{t.steps.chain}</span>
          </h3>
          <p>{t.chainHelp}</p>
          <ol className="chain">
            {blocks.map((block) => (
              <Block key={block.before.blockNumber} block={block} />
            ))}
          </ol>
          {receiptBlock !== null && <p className="receipt-card">{t.receipt(receiptBlock, after.blocks.length)}</p>}
        </li>
        <li>
          <h3>
            <span>{t.steps.verification}</span>
          </h3>
          <div className={classes('outcome', detected ? 'detected' : 'undetected')} role="status">
            <strong className="outcome-title">{detected ? t.detected : t.undetected}</strong>
            {detected && (
              <ul>
                {problems.map((problem) => (
                  <li key={`${problem.code}-${problem.blockNumber}-${problem.firstId}`}>
                    <strong>{texts.problemTypes[problem.type]}.</strong> {findingText(texts, problem)}
                  </li>
                ))}
              </ul>
            )}
            <p>{t.attacks[attack].why}</p>
          </div>
        </li>
      </ol>
    </>
  )
}

/** The attacked record as it was sealed and as it is. */
function BeforeAfter({ record: { before, after } }: { record: RecordView }) {
  const t = useMessages().integrity.simulator
  return (
    <div className="before-after">
      <RecordCard title={t.before} record={before} />
      <span className="turn" aria-hidden="true" />
      {after ? (
        <RecordCard title={t.after} record={after} was={before} />
      ) : (
        <div className="record-card gone">
          <h4>{t.after}</h4>
          <p>{t.recordGone}</p>
        </div>
      )}
    </div>
  )
}

function RecordCard({ title, record, was }: { title: string; record: SimulatedRecord; was?: SimulatedRecord }) {
  const texts = useMessages()
  const t = texts.integrity.simulator
  return (
    <div className="record-card">
      <h4>{title}</h4>
      <p>
        <span className="sku">{record.sku}</span> {record.productName}
      </p>
      <p className="muted">
        {t.movement(record.movementId)}, {texts.movements.types[record.type]}, <span className="sku">{record.branchCode}</span>, {dateTime(record.occurredAt)}
      </p>
      <dl>
        <div className={was && was.qty !== record.qty ? 'changed' : undefined}>
          <dt>{texts.fields.quantity}</dt>
          <dd>{signed(record.qty)}</dd>
        </div>
        <div className={was && was.hash !== record.hash ? 'changed' : undefined}>
          <dt>{t.hash}</dt>
          <dd>
            <code title={record.hash}>{shortHash(record.hash)}</code>
          </dd>
        </div>
      </dl>
    </div>
  )
}

function Block({ block: { before, after, records, failed } }: { block: BlockView }) {
  const t = useMessages().integrity.simulator
  const state = !after ? 'removed' : failed.size > 0 ? 'broken' : 'sound'
  const { previousHash, hash } = after ?? before
  const first = before.blockNumber === 1
  const rewritten = after !== undefined && after.hash !== before.hash
  return (
    <li className={`sim-block is-${state}`}>
      <h4>
        {t.block(before.blockNumber)} <span className="block-state">{t.blockStates[state]}</span>
      </h4>
      <p className={classes('link-line', previousHash !== before.previousHash && 'changed')}>
        {t.previousHash} {first ? <span>{t.firstBlock}</span> : <code title={previousHash}>{shortHash(previousHash)}</code>}
      </p>
      <ul className="sim-records">
        {records.map((record) => (
          <li key={record.before.movementId} className={classes(after && record.changed && 'changed', !record.after && 'gone')}>
            <span className="sku">{record.before.sku}</span>
            <span className="num">{signed((record.after ?? record.before).qty)}</span>
            <code title={(record.after ?? record.before).hash}>{(record.after ?? record.before).hash.slice(0, 6)}</code>
          </li>
        ))}
      </ul>
      <p className={classes('link-line', rewritten && 'changed')}>
        {t.blockHash} <code title={hash}>{shortHash(hash)}</code>
      </p>
      {after ? (
        <ul className="checks">
          {checks.filter((check) => check !== 'link' || !first).map((check) => (
            <li key={check} className={failed.has(check) ? 'fails' : 'passes'}>
              {t.checks[check][failed.has(check) ? 'fails' : 'passes']}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t.notThere}</p>
      )}
    </li>
  )
}
