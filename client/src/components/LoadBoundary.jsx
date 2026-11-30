import { Component } from 'react';
import { Icon } from './icons.jsx';

// Catches a part of the app that failed to load (usually: the portal was updated while this tab was
// open) and offers a reload, instead of leaving a blank screen or a button that does nothing.
export default class LoadBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err) {
    console.error('[portal] part of the app failed to load:', err?.message);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="viewer" role="alertdialog" aria-modal="true" aria-label="Portal updated">
        <div className="viewer-bar">
          <strong className="viewer-title">The portal was updated</strong>
          {this.props.onClose && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { this.setState({ failed: false }); this.props.onClose(); }}>
              <Icon name="close" size={16} />
              Close
            </button>
          )}
        </div>
        <div className="viewer-body">
          <div className="state">
            <span className="state-icon"><Icon name="refresh" size={22} /></span>
            <strong>A newer version of the portal is available</strong>
            <span>Reload the page to open this report.</span>
            <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
              <Icon name="refresh" size={16} />
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
