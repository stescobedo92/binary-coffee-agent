import type { ViewState } from '../core/workspace'
export const events = ['complete', 'failed', 'approval', 'maintenance'] as const
type EventName = (typeof events)[number]
export function alerts(before: ViewState['sessions'], after: ViewState['sessions']) {
  const result: EventName[] = []
  for (const next of after) {
    const prev = before.find((s) => s.id === next.id)
    if (!prev) continue
    if (next.failedCheck && prev.failedCheck !== next.failedCheck) result.push('failed')
    else if (next.status === 'permission' && prev.status !== 'permission') result.push('approval')
    else if (
      (prev.status === 'busy' || prev.status === 'permission') &&
      !next.interrupted &&
      !next.failedCheck &&
      ['unread', 'idle'].includes(next.status)
    )
      result.push('complete')
  }
  return [...new Set(result)]
}
export async function desktopAlert(event: EventName | 'test', es: boolean) {
  const messages = {
    maintenance: es ? 'Nuevos hallazgos de mantenimiento' : 'New maintenance findings',
    complete: es ? 'Tarea completada' : 'Task finished',
    failed: es ? 'Falló una prueba' : 'Test failed',
    approval: es ? 'Permiso pendiente' : 'Approval requested',
    test: es ? 'Notificaciones activas' : 'Notifications enabled',
  }
  // Only static UI labels cross the operating-system boundary. No prompts,
  // terminal output, repository names, arguments from the model or credentials.
  const text = messages[event]
  const args =
    process.platform === 'win32'
      ? [
          'powershell.exe',
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          [
            "$ErrorActionPreference='Stop'",
            '$null=[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]',
            '$xml=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
            "$labels=$xml.GetElementsByTagName('text')",
            "$null=$labels.Item(0).AppendChild($xml.CreateTextNode('Binary Coffee'))",
            "$null=$labels.Item(1).AppendChild($xml.CreateTextNode('" + text + "'))",
            '$toast=[Windows.UI.Notifications.ToastNotification]::new($xml)',
            "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Microsoft.Windows.PowerShell').Show($toast)",
          ].join(';'),
        ]
      : process.platform === 'darwin'
        ? ['osascript', '-e', 'display notification "' + text + '" with title "Binary Coffee"']
        : ['notify-send', 'Binary Coffee', text]
  return (
    (await Bun.spawn(args, { stdout: 'ignore', stderr: 'ignore', stdin: 'ignore', timeout: 8000 })
      .exited) === 0
  )
}
