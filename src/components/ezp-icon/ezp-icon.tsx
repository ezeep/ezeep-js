import { Component, Host, Prop, State, Watch, getAssetPath, h } from '@stencil/core'
import { IconNameTypes, IconSizeTypes } from '../../shared/types'

@Component({
  tag: 'ezp-icon',
  styleUrl: 'ezp-icon.scss',
  shadow: true,
  assetsDirs: ['assets'],
})
export class EzpIcon {
  /** Counts glyph requests, so an answer that arrives late for a name the icon
   *  no longer has cannot replace the glyph of the name it has now. */
  private request = 0

  @State() private glyph?: string

  /**
   *
   * Properties
   *
   */

  /** Description... */
  @Prop() name!: IconNameTypes

  /** Description... */
  @Prop() size: IconSizeTypes = 'normal'

  /** Description... */
  @Prop() framed: boolean = false

  /**
   *
   * Lifecycle methods
   *
   */

  async componentWillLoad() {
    await this.loadGlyph()
  }

  /**
   *
   * Watchers
   *
   */

  /** The glyph is fetched, not rendered from the name, so a new name needs a
   *  new fetch: without it the icon kept showing the glyph it mounted with. */
  @Watch('name')
  watchName() {
    return this.loadGlyph()
  }

  /**
   *
   * Private methods
   *
   */

  private async loadGlyph() {
    const request = ++this.request
    let glyph: string | undefined

    try {
      const response = await fetch(getAssetPath(`./assets/glyph-${this.name}.svg`))
      const text = response.ok ? await response.text() : ''
      // A server may answer for a missing file with an error page, or with the
      // host app's own HTML: only ever inject what is an SVG.
      if (/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) glyph = text
    } catch {
      // Missing/unfetchable glyph — render nothing rather than crash.
    }

    if (request === this.request) this.glyph = glyph
  }

  /**
   *
   * Render method
   *
   */

  render() {
    return (
      // Decorative: icons here always sit next to a label or live-region text,
      // so hide them from the accessibility tree to avoid double announcements.
      <Host class={`${this.size} ${this.framed ? 'framed' : ''}`} aria-hidden="true">
        <div id="glyph" innerHTML={this.glyph} />
      </Host>
    )
  }
}
