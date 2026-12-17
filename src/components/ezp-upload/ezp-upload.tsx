import { Component, Element, Host, Listen, Event, EventEmitter, State, h } from '@stencil/core'
import { firstVisibleChild, subscribeToLanguageChange } from '../../utils/utils'
import i18next from 'i18next'

/** File formats advertised to the user as supported for printing. */
const SUPPORTED_FORMATS = ['PDF', 'DOCX', 'PNG', 'JPG', 'XLSX']

@Component({
  tag: 'ezp-upload',
  styleUrl: 'ezp-upload.scss',
  shadow: true,
})
export class EzpUpload {
  @Element() host: HTMLEzpUploadElement

  private input?: HTMLInputElement
  private form?: HTMLFormElement
  private unsubscribeLanguage?: () => void

  connectedCallback() {
    this.unsubscribeLanguage = subscribeToLanguageChange(this)
  }

  disconnectedCallback() {
    this.unsubscribeLanguage?.()
  }

  /**
   *
   * States
   *
   */

  @State() selectedFiles: File[] = []
  @State() dragging: boolean = false
  /** First row of the file list that is at least partly in view. Its tooltip
   *  opens downwards, as there is no list left above it to cover. */
  @State() firstVisibleFile: number = 0

  /**
   *
   * Events
   *
   */

  /** Keeps the parent's file state in sync as the selection changes. */
  @Event() uploadFile: EventEmitter<File[]>

  /** Fired when the user confirms the selection and wants to move on to print options. */
  @Event() uploadContinue: EventEmitter<File[]>

  /** Fired when the user cancels, closing the print flow in the host app. */
  @Event() printCancel: EventEmitter<MouseEvent>

  /**
   *
   * Listeners
   *
   */

  // dragenter/dragleave bubble from every child the pointer crosses, and the
  // next child's enter fires before the previous one's leave, so count depth
  // instead of toggling. This only balances if every entered element stays
  // connected until its dragleave fires, so the render never removes anything
  // while `dragging` flips (see the drop overlay below).
  private dragDepth = 0

  @Listen('dragenter', { passive: false })
  handleDragEnter(event?: DragEvent) {
    // Accept here as well as on dragover: when the element under the pointer
    // changes, the browser takes the drop effect from dragenter alone.
    event?.preventDefault()
    this.dragDepth++
    this.dragging = true
  }

  @Listen('dragover', { passive: false })
  handleDragOver(event: DragEvent) {
    event.stopPropagation()
    event.preventDefault()
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy'
    }
  }

  @Listen('dragleave')
  handleDragLeave() {
    this.dragDepth = Math.max(0, this.dragDepth - 1)
    this.dragging = this.dragDepth > 0
  }

  @Listen('drop', { passive: false })
  handleDrop(event: DragEvent) {
    event.stopPropagation()
    event.preventDefault()

    this.dragDepth = 0
    this.dragging = false
    const files = Array.from(event.dataTransfer?.files ?? [])
    // Add new files to existing selection instead of replacing
    this.selectedFiles = [...this.selectedFiles, ...files]
    this.uploadFile.emit(this.selectedFiles)
  }

  // A drag that ends anywhere else (dropped elsewhere on the page, or
  // cancelled) must not leave the card stuck in its drop state.
  @Listen('drop', { target: 'window' })
  @Listen('dragend', { target: 'window' })
  resetDrag() {
    this.dragDepth = 0
    this.dragging = false
  }

  /**
   * Reset the card when the flow it belongs to is cancelled. The signal travels
   * through the document, where every `ezp-printing` on the page hears it, so
   * one that names another component as its source is not for this card. A
   * signal that names no component — sent by a host page, say — still resets
   * them all.
   */
  @Listen('printCancel', { target: 'document' })
  listenPrintCancel(event?: Event) {
    if (!this.isFromOwnComponent(event)) return
    this.form?.reset()
    this.selectedFiles = []
    this.firstVisibleFile = 0
    this.resetDrag()
  }

  /**
   *
   * Private methods
   *
   */

  private isFromOwnComponent(event?: Event): boolean {
    const owner = (this.host?.getRootNode?.() as ShadowRoot | undefined)?.host
    if (!event || !owner) return true
    const isPrinting = (node: unknown) => (node as Element | null)?.tagName === 'EZP-PRINTING'
    // Only a component counts as a source: a host page may put anything it
    // likes into `detail`, and its signal is still meant for every card.
    const named = (event as CustomEvent).detail?.source
    const source = isPrinting(named) ? named : (event.composedPath?.() ?? []).find(isPrinting)
    return !source || source === owner
  }

  // Stable per-File keys, so removing a row doesn't make Stencil reuse the
  // following rows' DOM. Keyed by identity: the same file picked twice still
  // gets two distinct rows.
  private fileKeys = new WeakMap<File, number>()
  private nextFileKey = 0

  private fileKey(file: File): number {
    if (!this.fileKeys.has(file)) {
      this.fileKeys.set(file, this.nextFileKey++)
    }
    return this.fileKeys.get(file)!
  }

  /** Opens the native file picker from our own buttons. */
  private openPicker = () => {
    this.input?.click()
  }

  private handleInput = () => {
    const files = Array.from(this.input?.files ?? [])
    // Add new files to existing selection instead of replacing
    this.selectedFiles = [...this.selectedFiles, ...files]
    this.uploadFile.emit(this.selectedFiles)
    // Reset the input so the same file can be selected again
    if (this.input) {
      this.input.value = ''
    }
  }

  private removeFile = (event: MouseEvent, index: number) => {
    event.preventDefault()
    event.stopPropagation()
    this.selectedFiles = this.selectedFiles.filter((_, i) => i !== index)
    this.uploadFile.emit(this.selectedFiles)
    // Reset the input so it's ready for new selections
    if (this.input) {
      this.input.value = ''
    }
  }

  private handleCancel = () => {
    if (this.selectedFiles.length === 0) return
    // Closing is the host's call: the event bubbles to `ezp-printing`, which
    // ends the print flow. It also reaches the document, where our own
    // `printCancel` listener resets the form and the selection.
    this.printCancel.emit()
  }

  private handleFilesScroll = (event: Event) => {
    const first = firstVisibleChild(event.currentTarget as HTMLElement)
    // Scroll fires every frame; only a change of row is worth a render.
    if (first >= 0 && first !== this.firstVisibleFile) this.firstVisibleFile = first
  }

  private handleContinue = () => {
    if (this.selectedFiles.length === 0) return
    this.uploadContinue.emit(this.selectedFiles)
  }

  /** Extract a short, upper-cased file-type label from the file name. */
  private fileType(name: string): string {
    const extension = name.split('.').pop()
    return extension && extension !== name
      ? extension.toUpperCase()
      : i18next.t('upload.file_type_fallback')
  }

  /** Human-readable file size (matches the mockup's "14.6 KB" style). */
  private formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    const units = ['KB', 'MB', 'GB']
    let size = bytes / 1024
    let unit = 0
    while (size >= 1024 && unit < units.length - 1) {
      size /= 1024
      unit++
    }
    return `${size.toFixed(1)} ${units[unit]}`
  }

  /**
   *
   * Render method
   *
   */

  render() {
    const hasFiles = this.selectedFiles.length > 0

    return (
      <Host class={{ dragging: this.dragging }}>
        <form id="form" ref={(form) => (this.form = form)}>
          <input
            type="file"
            name="input"
            id="input"
            multiple
            aria-label={i18next.t('upload.choose_files')}
            ref={(input) => (this.input = input)}
            onInput={this.handleInput}
          />

          <div id="modal">
            <div id="body-frame">
              <div id="body">
                {!hasFiles && (
                  <div id="dropzone">
                    <ezp-icon id="dropzone-icon" name="cloud-upload" />
                    {/* Both states stay mounted and CSS picks one: removing the
                        prompt under the pointer would swallow its dragleave. */}
                    <ezp-label
                      id="dropzone-title"
                      level="primary"
                      weight="heavy"
                      text={i18next.t('upload.dropzone_title')}
                    />
                    <div id="dropzone-prompt">
                      <ezp-text-button
                        id="choose"
                        type="button"
                        onClick={this.openPicker}
                        label={i18next.t('upload.choose_files')}
                      />
                      <ezp-label
                        id="drag-hint"
                        level="secondary"
                        weight="strong"
                        text={i18next.t('upload.drag_hint')}
                      />
                      <ezp-label
                        id="formats"
                        level="tertiary"
                        text={SUPPORTED_FORMATS.join(', ')}
                      />
                    </div>
                  </div>
                )}

                {hasFiles && (
                  <div id="files">
                    <div id="file-list" onScroll={this.handleFilesScroll}>
                      {this.selectedFiles.map((file, index) => (
                        <div key={this.fileKey(file)} class="file" data-tooltip-row>
                          {/* The name below already carries the extension. */}
                          <span class="file-type" aria-hidden="true">
                            {this.fileType(file.name)}
                          </span>
                          <div class="file-details">
                            {/* The topmost row in view has the edge of the list
                                above it, so its tooltip opens downwards instead. */}
                            <ezp-file-name
                              class="file-name"
                              weight="heavy"
                              name={file.name}
                              anchor="parent"
                              placement={index === this.firstVisibleFile ? 'bottom' : 'top'}
                            />
                            <ezp-label
                              class="file-size"
                              level="tertiary"
                              text={this.formatSize(file.size)}
                            />
                          </div>
                          <button
                            type="button"
                            class="file-remove"
                            aria-label={i18next.t('upload.remove_file')}
                            onClick={(event) => this.removeFile(event, index)}
                          >
                            <ezp-icon name="close" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button type="button" id="add-more" onClick={this.openPicker}>
                      <ezp-icon name="plus" />
                      <ezp-label
                        level="secondary"
                        weight="heavy"
                        text={i18next.t('upload.add_more')}
                      />
                    </button>
                  </div>
                )}
              </div>

              {/* Laid over the file list rather than replacing it, so the row
                  under the pointer stays in the DOM for the whole drag. */}
              {hasFiles && this.dragging && (
                <div id="drop-overlay" aria-hidden="true">
                  <ezp-icon id="dropzone-icon" name="cloud-upload" />
                  <ezp-label
                    level="primary"
                    weight="heavy"
                    text={i18next.t('upload.dropzone_title')}
                  />
                </div>
              )}
            </div>

            <div id="footer">
              <ezp-text-button
                id="clear"
                type="button"
                level="secondary"
                disabled={!hasFiles}
                onClick={this.handleCancel}
                label={i18next.t('upload.remove_files')}
                class="action"
              />
              <ezp-text-button
                id="continue"
                type="button"
                disabled={!hasFiles}
                onClick={this.handleContinue}
                label={i18next.t('upload.continue')}
                class="action"
              />
            </div>
          </div>
        </form>
      </Host>
    )
  }
}
