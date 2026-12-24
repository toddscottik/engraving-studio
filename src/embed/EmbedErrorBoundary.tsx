import { Component, type ReactNode } from 'react'
import { Button } from '@mantine/core'

type Props = { children: ReactNode }
type State = { failed: boolean }

// Keep an unexpected rendering error from leaving a blank iframe.
export class EmbedErrorBoundary extends Component<Props, State> {
  state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <main className="embed-state" role="alert" data-embed-state="error">
        <div className="embed-state-card">
          <h1>Personalization unavailable</h1>
          <p>The personalization editor could not be displayed. Reload to try again.</p>
          <Button size="sm" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </main>
    )
  }
}
