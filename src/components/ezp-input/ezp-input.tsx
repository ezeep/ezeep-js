import { Component, Host, Prop, h, State, EventEmitter, Event } from '@stencil/core'
import { IconNameTypes } from './../../shared/types'

@Component({
  tag: 'ezp-input',
  styleUrl: 'ezp-input.scss',
  shadow: true,
})
export class EzpInput {
  private input?: HTMLInputElement
  private timeout: ReturnType<typeof setTimeout> | null = null

  /**
   *
   * Properties
   *
   */

  /** Description... */
  @Prop() label: string = 'Label'

  /** Description... */
  @Prop({ mutable: true }) value: number | string

  /** Description... */
  @Prop() type: string = 'text'

  /** Description... */
  @Prop() icon: IconNameTypes

  /** Description... */
  @Prop({ reflect: true }) suffix: string

  /** Description... */
  @Prop() eventType: string

  /** Description... */
  @Prop() placeholder: string = ''

  /**
   *
   * Events
   *
   */

  @Event() inputValueChanged: EventEmitter<{ type: string; value: string | number }>

  /**
   *
   * States
   *
   */
  @State() focused: boolean = false

  handleChange(event: Event) {
    if (this.timeout) {
      clearTimeout(this.timeout)
    }
    const target = event.target as HTMLInputElement
    this.value = target.value ? target.value : this.type === 'number' ? 0 : ''
    this.timeout = setTimeout(() => {
      this.inputValueChanged.emit({
        // Optional: a field used on its own still has to report its change.
        type: (this.eventType ?? '').toLowerCase(),
        value: this.value,
      })
    }, 500)
  }

  private setFocus = () => {
    this.input?.focus()
  }

  private handleBlur = () => {
    this.focused = false
  }

  private handleFocus = () => {
    this.focused = true
  }

  render() {
    const hasIcon = !!this.icon

    return (
      <Host class={{ focused: this.focused, 'has-icon': hasIcon }} onClick={this.setFocus}>
        {hasIcon ? <ezp-icon id="icon" name={this.icon} /> : null}
        <ezp-label id="label" noWrap level="secondary" text={this.label} />
        <input
          id="input"
          type={this.type}
          value={this.value}
          placeholder={this.placeholder}
          aria-label={this.label}
          onInput={(event) => this.handleChange(event)}
          ref={(input) => (this.input = input)}
          onFocus={this.handleFocus}
          onBlur={this.handleBlur}
        />
        {this.suffix ? <ezp-label id="suffix" level="secondary" text={this.suffix} /> : null}
      </Host>
    )
  }
}
