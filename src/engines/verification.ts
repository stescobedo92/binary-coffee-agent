import type { Change, Emit, Engine, Prompt, Task } from '../core/engine'
import { reviewPrompt } from '../core/team'
import { planTests, runTests, testStamp, type TestPlan } from '../storage/test-runner'
import { testRule } from './safeguards'

export class VerificationRun {
  failedPlan?: TestPlan
  private controller = new AbortController()
  private decision?: { id: string; resolve: (allow: boolean) => void }
  private reviewer?: Engine
  private get signal() {
    return this.controller.signal
  }
  constructor(
    private directory: string,
    private emit: Emit,
    private fork: () => Engine,
    private validate?: () => Promise<void>,
  ) {}
  reply(id: string, allow: boolean) {
    if (!this.decision || this.decision.id !== id) return false
    const resolve = this.decision.resolve
    this.decision = undefined
    this.emit({ type: 'resolved', id })
    resolve(allow)
    return true
  }
  cancel() {
    this.controller.abort()
    if (this.decision) this.reply(this.decision.id, false)
    void this.reviewer?.cancel().catch(() => {})
  }
  private line(text: string) {
    this.emit({ type: 'delta', text: '\n\n' + text + '\n' })
  }
  private request(task: Task, details: string, argv: string[]) {
    const id = crypto.randomUUID()
    return new Promise<boolean>((resolve) => {
      this.decision = { id, resolve }
      this.emit({
        type: 'permission',
        request: {
          id,
          action: 'shell',
          taskID: task.id,
          details,
          rule: testRule(this.directory, details, argv),
        },
      })
    })
  }
  async run(p: Prompt, changes: Change[], repeat?: TestPlan) {
    const es = p.language === 'es'
    let verdict = ''
    if (p.verification === 'both' || p.verification === 'tests') {
      const plan =
        repeat ??
        (await planTests(
          this.directory,
          changes.map((c) => c.file),
        ))
      if (this.signal.aborted) return
      if (!plan) {
        verdict = es
          ? 'No se encontró una prueba relacionada ni un script de pruebas.'
          : 'No matching tests or test script found.'
      } else {
        const task: Task = {
          id: crypto.randomUUID(),
          name: 'tests',
          localCheck: true,
          status: 'running',
          detail: plan.command,
        }
        this.emit({ type: 'task', task })
        const allowed = await this.request(task, plan.command, plan.argv)
        if (!allowed) {
          this.emit({ type: 'task', task: { ...task, status: 'failed', issue: 'rejected' } })
          verdict = es ? 'Ejecución rechazada.' : 'Test run declined.'
        } else {
          try {
            // Recheck the checkout after waiting for the user's decision.
            await this.validate?.()
            const stamp = await testStamp(this.directory, plan)
            if (plan.stamp && stamp !== plan.stamp) {
              this.emit({ type: 'task', task: { ...task, status: 'failed' } })
              this.line(
                es
                  ? 'La prueba o su configuración cambió. Verificación detenida.'
                  : 'Test or configuration changed. Verification stopped.',
              )
              return
            }
            const result = await runTests(this.directory, plan, this.signal)
            this.emit({ type: 'console', id: task.id, command: plan.command, output: result.output })
            const passed = result.exitCode === 0
            if (!passed) this.failedPlan = { ...plan, stamp }
            this.emit({
              type: 'task',
              task: { ...task, status: passed ? 'done' : 'failed', exitCode: result.exitCode },
            })
            verdict = [
              passed
                ? es
                  ? 'Comando completado'
                  : 'Command completed'
                : es
                  ? 'Falló la prueba'
                  : 'Test command failed',
              'exit ' + result.exitCode,
              ...result.counts,
            ].join(' · ')
          } catch {
            this.emit({ type: 'task', task: { ...task, status: 'failed' } })
            verdict = es ? 'No se pudo completar la ejecución.' : 'Could not finish the test command.'
          }
        }
      }
      if (this.signal.aborted) return
      this.line('**' + (es ? 'Pruebas' : 'Tests') + '** · ' + verdict)
    }
    if (p.verification === 'review' || p.verification === 'both') {
      this.line(es ? '### Revisión de código' : '### Code review')
      await this.review(p, changes, verdict)
    }
  }
  private async review(p: Prompt, changes: Change[], verdict: string) {
    const reviewer = (this.reviewer = this.fork())
    let reference: string | undefined
    let finish!: (ok: boolean) => void
    const done = new Promise<boolean>((resolve) => {
      finish = resolve
    })
    const abort = () => finish(false)
    const timeout = setTimeout(abort, 120000)
    this.signal.addEventListener('abort', abort, { once: true })
    try {
      await reviewer.open((e) => {
        if (e.type === 'reference') reference = e.id
        if (e.type === 'delta' || e.type === 'thinking') this.emit(e)
        if (e.type === 'finished') finish(!e.error && !e.interrupted)
        if (e.type === 'permission' || e.type === 'question') finish(false)
      })
      if (this.signal.aborted) return
      void reviewer
        .send({
          mode: 'ask',
          notes: p.notes,
          model: p.model,
          agent: p.agent,
          effort: p.effort,
          language: p.language,
          text: reviewPrompt(p.text, [{ text: verdict, changes }], p.language),
        })
        .catch(abort)
      if (!(await done) && !this.signal.aborted) throw Error('Review unavailable')
    } finally {
      clearTimeout(timeout)
      this.signal.removeEventListener('abort', abort)
      await reviewer.cancel().catch(() => {})
      if (reference) await reviewer.remove?.(reference).catch(() => {})
      await reviewer.close().catch(() => {})
      this.reviewer = undefined
    }
  }
}
