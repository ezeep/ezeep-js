import { Component, Element, Host, Prop, Listen, Event, EventEmitter, h } from '@stencil/core'

@Component({
  tag: 'ezp-backdrop',
  styleUrl: 'ezp-backdrop.scss',
  shadow: true,
})
export class EzpBackdrop {
  @Element() component!: HTMLEzpBackdropElement
  @Prop({ mutable: true }) visible: boolean = true
  @Event() backdropHideStart: EventEmitter<void>
  @Event() backdropHideEnd: EventEmitter<void>

  private handleClick() {
    this.visible = false
    this.backdropHideStart.emit()
  }

  @Listen('animationend')
  listenAnimationEnd(event: AnimationEvent) {
    // Only the fade-out ends a hide. The fade-in's `animationend` can arrive
    // after the backdrop was told to hide, and would announce the end early
    // (and then a second time, when the fade-out really ends).
    if (!this.visible && event.animationName === 'host-out') {
      this.backdropHideEnd.emit()
    }
  }

  render() {
    return <Host class={{ hide: !this.visible }} onClick={() => this.handleClick()} />
  }
}
