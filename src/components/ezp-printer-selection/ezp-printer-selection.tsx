import {
  Component,
  Host,
  Listen,
  Event,
  EventEmitter,
  State,
  h,
  Prop,
  Fragment,
} from '@stencil/core'
import i18next from 'i18next'
import authStore, { pendingAuthCheck } from '../../services/auth'
import printStore, { EzpPrintService } from '../../services/print'
import userStore, { EzpUserService } from '../../services/user'
import { Printer, PrinterConfig, PrinterProperties, JobStatusResponse } from '../../shared/types'
import {
  managePaperDimensions,
  poll,
  removeEmptyStrings,
  subscribeToLanguageChange,
} from '../../utils/utils'
import {
  PAPER_ID,
  firstVisibleChild,
  validatePageRange,
  formatPageRange,
} from '../../utils/utils'
import {
  applySavedProperties,
  classifyJobStatus,
  hasTrays,
  hasNoTrays,
  pickRememberedProperties,
} from '../../utils/printer'
import { uploadAndPrintFile } from '../../services/print-job'
import { storage } from '../../shared/storage'
import {
  HUB_DRIVER_ERROR_CODES,
  PRINT_REJECTED_CODE,
  FILE_EXPIRED_STATUS,
  POLL_INTERVAL_MS,
  MAX_POLL_ATTEMPTS,
  HUB_TIMEOUT_MS,
} from '../../shared/constants'

@Component({
  tag: 'ezp-printer-selection',
  styleUrl: 'ezp-printer-selection.scss',
  shadow: true,
})
export class EzpPrinterSelection {
  private fileExtension = ''
  private printService: EzpPrintService
  private unsubscribeLanguage?: () => void
  private unregisterFetchInterceptor?: () => void
  public duplexOptions = [
    {
      id: 1,
      title: i18next.t('printer_selection.duplex_none'),
    },
    {
      id: 2,
      title: i18next.t('printer_selection.duplex_long'),
    },
    {
      id: 3,
      title: i18next.t('printer_selection.duplex_short'),
    },
  ]
  public ColorOptions = [
    {
      id: 1,
      title: i18next.t('printer_selection.color_color'),
    },
    {
      id: 2,
      title: i18next.t('printer_selection.color_grayscale'),
    },
  ]
  private printButton?: HTMLButtonElement
  private printerSelect?: HTMLEzpSelectElement
  private printerConfigRequest = 0
  /** Closing an error card removes the button that had focus; the form under
   *  it is usable again only after the next render. */
  private focusPrintAfterRender = false

  /**
   *
   * Properties
   *
   */
  @Prop() clientID: string
  @Prop() redirectURI: string
  @Prop({ mutable: true }) filename: string
  @Prop() fileurl: string
  @Prop({ mutable: true }) filetype: string
  @Prop({ mutable: true }) fileid: string
  @Prop() files: File[]
  @Prop() hidemenu: boolean = false
  @Prop() hideheader: boolean = false
  @Prop() seamless: boolean

  /**
   *
   * States
   *
   */
  @State() loading: boolean = true
  @State() printProcessing: boolean = false
  @State() pageRangeInvalid: boolean = false
  @State() uploading: boolean = false
  @State() preparingUpload: boolean = false
  @State() printSuccess: boolean = false
  @State() printFailed: boolean = false
  @State() printTimedOut: boolean = false
  @State() notSupported: boolean = false
  @State() noPrinters: boolean = false
  @State() hubDriverError: boolean = false
  @State() userMenuOpen: boolean = false
  @State() printStopped: boolean = false
  /** First row of the file list that is at least partly in view. Its tooltip
   *  opens downwards, as there is no list left above it to cover. */
  @State() firstVisibleFile: number = 0
  @State() userName: string
  /** Starts empty so the dialog can still render if the list never arrives. */
  @State() printers: Printer[] = []
  /** Starts empty so the dialog renders even if the list never loads. */
  @State() selectedPrinter: Printer = { id: '', location: '', name: '', is_queue: false }
  @State() printerConfig: PrinterConfig[]
  @State() selectedPrinterConfig: PrinterConfig = {
    Default: {
      Color: '',
      Duplex: '',
      Paper: '',
      Orientation: '',
      Resolution: '',
      Tray: '',
    },
    OrientationsSupported: [],
    PaperFormats: [],
    Resolutions: [],
    DuplexSupported: false,
    Color: false,
    Trays: [],
  }

  // needs to be initialised with empty strings
  @State() selectedProperties: PrinterProperties = {
    paper: '',
    paperid: '',
    color: false,
    duplex: true,
    duplexmode: 1,
    orientation: 1,
    copies: '',
    resolution: 0,
    paperlength: 0,
    paperwidth: 0,
    defaultSource: '',
    trayname: '',
    PageRanges: '',
  }

  /** True while a printer's capabilities are being fetched. */
  @State() loadingPrinterConfig: boolean = false

  @State() paperid: number | string | undefined
  @State() currentFileIndex: number = 0
  @State() totalFiles: number = 0
  @State() failedFiles: string[] = []
  @State() successfulFiles: string[] = []
  @State() partialSuccess: boolean = false

  /**
   *
   * Events
   *
   */

  /** Description... */
  @Event() printCancel: EventEmitter<MouseEvent>

  /** Cancel or close on this dialog: the user backs out of the print options
   *  only. Unlike `printCancel`, it leaves the selected files alone, so the
   *  host can return to the step they were chosen on. */
  @Event() printDismiss: EventEmitter<void>

  /** Description... */
  @Event() printSubmit: EventEmitter<MouseEvent>

  @Event() logout: EventEmitter<MouseEvent>

  /**
   *
   * Listeners
   *
   */

  @Listen('inputValueChanged')
  listenInputValueChanged(event: CustomEvent) {
    this.setSelectedProperties(event.detail)
  }

  @Listen('selectSelection')
  listenSelectSelection(event: CustomEvent) {
    this.setSelectedProperties(event.detail)
  }

  @Listen('stepperChanged')
  listenStepperChanged(event: CustomEvent) {
    this.selectedProperties.copies = event.detail
  }

  @Listen('userMenuClosure')
  listenUserMenuClosure() {
    this.userMenuOpen = false
  }

  @Listen('logoutEmitter')
  listenLogout() {
    this.printCancel.emit()
    this.logout.emit()
  }

  @Listen('statusCancel')
  listenStatusCancel(event: CustomEvent) {
    if (event.detail === 'print-processing') {
      this.printStopped = true
      this.printProcessing = false
      // Abort the print request
      this.printService.abortPrint()
    }
  }

  @Listen('statusClose')
  listenStatusClose(event: CustomEvent) {
    switch (event.detail) {
      case 'print-success':
        this.printSuccess = false
        this.partialSuccess = false
        this.failedFiles = []
        this.successfulFiles = []
        this.printCancel.emit()
        break
      case 'print-failed':
        this.printFailed = false
        this.focusPrintAfterRender = true
        break
      case 'print-timeout':
        // The job may still be completing; closing just dismisses the flow.
        this.printTimedOut = false
        this.printCancel.emit()
        break
      case 'hub-driver-error':
        this.hubDriverError = false
        this.focusPrintAfterRender = true
        break
      case 'not-supported':
        this.noPrinters = false
        break
      case 'no-printers':
        this.noPrinters = false
        this.printCancel.emit()
        break
    }
  }

  @Listen('statusRetry')
  listenStatusRetry(event: CustomEvent) {
    switch (event.detail) {
      case 'not-supported':
        this.printCancel.emit()
        break
      case 'print-failed':
        this.printFailed = false
        this.printProcessing = false
        this.handlePrint()
        break
      case 'print-timeout':
        this.printTimedOut = false
        this.printProcessing = false
        this.handlePrint()
        break
      case 'hub-driver-error':
        this.hubDriverError = false
        this.printProcessing = false
        this.handlePrint()
        break
    }
  }

  /**
   *
   * Private methods
   *
   */

  /** Description... */
  private handleCancel = () => {
    this.failedFiles = []
    this.successfulFiles = []
    this.partialSuccess = false
    this.hubDriverError = false
    this.printDismiss.emit()
  }

  /** Poll `validate` callback: maps a job status to component state, returns `true` to stop polling. */
  private validateData = (data: JobStatusResponse) => {
    const outcome = classifyJobStatus(data.jobstatus, this.selectedPrinter.is_queue)
    switch (outcome) {
      case 'processing':
        return false
      case 'success':
        this.printSuccess = true
        this.printProcessing = false
        return true
      case 'hub-error':
        this.hubDriverError = true
        this.printProcessing = false
        return true
      case 'failed':
      default:
        this.printFailed = true
        this.printProcessing = false
        return true
    }
  }

  /** Print needs a printer with its capabilities in hand, no job in flight and
   *  a valid page range. The config matters: between picking a printer and its
   *  properties arriving, the selection is set but the properties still hold
   *  blank defaults, and printing then saves those as that printer's settings. */
  private get printDisabled(): boolean {
    return (
      this.selectedPrinter.id === '' ||
      this.loadingPrinterConfig ||
      this.printProcessing ||
      this.pageRangeInvalid
    )
  }

  /** Description... */
  private handlePrint = async () => {
    this.printButton?.blur()
    this.printProcessing = true
    this.failedFiles = []
    this.successfulFiles = []
    this.partialSuccess = false
    this.hubDriverError = false

    // Set up timeout for hub printers to prevent infinite loading
    let hubTimeout: NodeJS.Timeout | undefined
    // Once the timeout has told the user the print failed, this attempt is
    // over. It stops at its next step: a file not yet submitted is not sent to
    // the printer, so that a retry does not print it twice, and a job already
    // submitted is no longer polled. Whatever is still in flight must not
    // replace the card on screen — or the state of a retry started since.
    let abandoned = false
    if (this.selectedPrinter.is_queue) {
      hubTimeout = setTimeout(() => {
        abandoned = true
        this.hubDriverError = true
        this.printProcessing = false
        // The attempt ends here for the user, so what follows a print happens
        // here too: a job already submitted may still come out with these
        // settings. The form is covered while printing, so they are the ones
        // the attempt started with.
        this.rememberSelection()
        this.printStopped = false
      }, HUB_TIMEOUT_MS)
    }

    // Resolve a print failure as either a hub-driver error or a generic failure,
    // and stop the processing/timeout state. (Collapses three identical branches.)
    const failByPrinterType = () => {
      if (this.selectedPrinter.is_queue) {
        this.hubDriverError = true
      } else {
        this.printFailed = true
      }
      this.printProcessing = false
      if (hubTimeout) clearTimeout(hubTimeout)
    }

    // we have to initialse this obj with empty strings to display the select component
    // but don't want to send any attributes with empty strings to the API
    if (hasNoTrays(this.selectedPrinterConfig)) {
      delete this.selectedProperties.trayname
      delete this.selectedProperties.defaultSource
    }
    let cleanPrintProperties: PrinterProperties = removeEmptyStrings(this.selectedProperties)
    cleanPrintProperties = managePaperDimensions(cleanPrintProperties)
    if (cleanPrintProperties.PageRanges)
      cleanPrintProperties.PageRanges = formatPageRange(cleanPrintProperties.PageRanges)

    // put it in store for further use
    printStore.state.fileUrl = this.fileurl
    printStore.state.fileID = this.fileid
    printStore.state.fileType = this.filetype
    printStore.state.printerID = this.selectedPrinter.id
    printStore.state.printerProperties = this.selectedProperties
    printStore.state.fileName = this.filename

    if (this.fileurl) {
      this.printService
        .printFileByUrl(
          authStore.state.accessToken,
          this.fileurl,
          this.filetype,
          this.selectedPrinter.id,
          cleanPrintProperties,
          this.filename,
        )
        .then((response) => {
          if (response.status === 200 && this.selectedPrinter.is_queue) {
            this.printProcessing = false
            this.printSuccess = true
            if (hubTimeout) clearTimeout(hubTimeout)
          }

          if (response.status === FILE_EXPIRED_STATUS) {
            // The file expired server-side. Parse the fresh fileid first, then
            // reprint by fileID and RETURN that promise so the reprint's parsed
            // PrintResponse (with its jobid) flows to the next `.then` and gets
            // polled — otherwise the reprint is untracked and a successful
            // reprint is reported as a failure.
            return response.json().then((data) => {
              this.fileid = data.fileid
              return this.printService.printByFileID(
                authStore.state.accessToken,
                this.fileid,
                this.filetype,
                this.selectedPrinter.id,
                cleanPrintProperties,
                this.filename,
              )
            })
          } else {
            return response.json()
          }
        })
        .then((data) => {
          if (data.code === PRINT_REJECTED_CODE) {
            this.printFailed = true
            this.printProcessing = false
            if (hubTimeout) clearTimeout(hubTimeout)
          } else if (this.selectedPrinter.is_queue && HUB_DRIVER_ERROR_CODES.includes(data.code)) {
            // Hub printer specific errors - likely driver not assigned
            this.hubDriverError = true
            this.printProcessing = false
            if (hubTimeout) clearTimeout(hubTimeout)
          } else if (data.jobid) {
            printStore.state.jobID = data.jobid
            poll({
              fn: this.printService.getPrintStatus,
              validate: this.validateData,
              interval: POLL_INTERVAL_MS,
              maxAttempts: MAX_POLL_ATTEMPTS,
            }).catch((error) => {
              if (this.isTimeoutError(error)) {
                // Status poll timed out — the job may still finish on the printer.
                this.printTimedOut = true
                this.printProcessing = false
              } else {
                // Polling failed — for hub printers this usually means a driver issue.
                failByPrinterType()
              }
            })
          } else {
            // No job ID returned — treat as a hub or generic failure.
            failByPrinterType()
          }
        })
        .catch(() => {
          failByPrinterType()
        })
    } else if (this.files && this.files.length > 1) {
      await this.processMultipleFiles(this.files, cleanPrintProperties, () => abandoned)
      if (abandoned) return
      if (hubTimeout) clearTimeout(hubTimeout)
    } else if (this.files && this.files.length === 1) {
      // --- Begin: Consistent single file handling ---
      this.totalFiles = 1
      this.currentFileIndex = 0
      this.failedFiles = []
      this.successfulFiles = []
      try {
        await this.processSingleFile(this.files[0], cleanPrintProperties, () => abandoned)
        if (abandoned) return
        this.successfulFiles.push(this.files[0].name)
        this.printSuccess = true
        this.partialSuccess = false
        this.printProcessing = false
      } catch (error) {
        if (abandoned) return
        this.partialSuccess = false
        this.printProcessing = false
        if (this.isTimeoutError(error)) {
          // The job may still be completing server-side — soften the message.
          this.printTimedOut = true
        } else {
          this.failedFiles.push(this.files[0].name)
          // Also for a queue's driver error: both cards read the same, and
          // setting `hubDriverError` as well left a second one to close.
          this.printFailed = true
        }
      }
      if (hubTimeout) clearTimeout(hubTimeout)
    }

    this.rememberSelection()

    this.printStopped = false
  }

  /** Keep this printer and its settings for the next print. Stored per printer,
   *  so each one keeps its own and no setting follows the user to a printer
   *  that cannot do it. */
  private rememberSelection() {
    if (!this.selectedPrinter.id) return

    storage.setPrinterSettings(
      this.selectedPrinter.id,
      pickRememberedProperties(this.selectedProperties),
    )
    storage.setPrinter(this.selectedPrinter)
  }

  private handleUserMenu = () => {
    this.userMenuOpen = true
  }

  private handleFilesScroll = (event: Event) => {
    const first = firstVisibleChild(event.currentTarget as HTMLElement)
    // Scroll fires every frame; only a change of row is worth a render.
    if (first >= 0 && first !== this.firstVisibleFile) this.firstVisibleFile = first
  }

  /**
   * Decide which printer the dialog opens on: the one last printed to, or the
   * user's only printer when there is nothing to choose between. Its settings
   * follow once its config is in, since they can only be validated against the
   * printer's capabilities.
   */
  private selectInitialPrinter() {
    const savedPrinter = storage.getPrinter()
    const savedIsAvailable = this.printers?.some((printer) => printer.id === savedPrinter?.id)

    // A printer the user no longer has must not stay preselected.
    if (savedPrinter && !savedIsAvailable) storage.clearSavedPrinter()

    if (savedPrinter && savedIsAvailable) {
      this.selectedPrinter = savedPrinter
    } else if (this.printers?.length === 1) {
      // Nothing to pick between: opening a dropdown with one entry in it is
      // busywork, so start on it.
      this.selectedPrinter = this.printers[0]
    } else {
      this.selectedPrinter = { id: '', location: '', name: '', is_queue: false }
    }

    this.setPaperid()
  }

  private setPaperid() {
    this.paperid = this.selectedProperties.paperid
  }

  private getUserInfo() {
    const userService = new EzpUserService()
    return userService.getUserInfo().then((user) => {
      userStore.state.user = user
      this.userName = userStore.state.user.display_name
    })
  }

  private async setSelectedProperties(eventDetails: {
    type: string
    id: string
    title: string
    is_queue: boolean
    value?: string | number
  }) {
    switch (eventDetails.type) {
      case 'printer': {
        const picked = this.printers.find((printer) => printer.id === eventDetails.id)
        this.selectedPrinter = picked ?? {
          id: eventDetails.id,
          name: eventDetails.title,
          location: '',
          is_queue: eventDetails.is_queue,
        }
        // Same guard as the initial load. Without it a failed fetch left the
        // printer selected while the config still described the *previous*
        // one: Print stayed enabled, the job went out with settings nothing
        // had checked against this printer, and those settings were then
        // saved under its id and restored on later opens.
        await this.loadSelectedPrinterConfig()
        break
      }
      case 'color':
        this.selectedProperties.color =
          eventDetails.title == i18next.t('printer_selection.color_color') ? true : false
        break
      case 'orientation':
        this.selectedProperties.orientation = eventDetails.id
        break
      case 'format':
        this.selectedProperties.paper = eventDetails.title
        this.selectedProperties.paperid = eventDetails.id
        break
      case 'quality':
        this.selectedProperties.resolution = eventDetails.title
        break
      case 'length':
        this.selectedProperties.paperlength = eventDetails.value
        break
      case 'width':
        this.selectedProperties.paperwidth = eventDetails.value
        break
      case 'tray':
        if (hasNoTrays(this.selectedPrinterConfig)) {
          delete this.selectedProperties.trayname
          delete this.selectedProperties.defaultSource
        }
        if (hasTrays(this.selectedPrinterConfig)) {
          this.selectedProperties.trayname = eventDetails.title
          this.selectedProperties.defaultSource = eventDetails.id
        }
        break
      case 'paper_ranges':
        // The page-range field is a text input, so the value is always a string.
        this.selectedProperties.PageRanges = eventDetails.value as string
        this.pageRangeInvalid = !validatePageRange(this.selectedProperties.PageRanges)
        break
      case 'duplex':
        if (
          eventDetails.title == i18next.t('printer_selection.duplex_none') ||
          eventDetails.title == i18next.t('printer_selection.duplex_long') ||
          eventDetails.title == i18next.t('printer_selection.duplex_short')
        ) {
          this.selectedProperties.duplex = true
        } else {
          this.selectedProperties.duplex = false
        }
        this.selectedProperties.duplexmode = eventDetails.id
        break
      default:
        break
    }

    this.setPaperid()
  }

  /** Upload + print a single file, reflecting progress into component state. */
  private async processSingleFile(
    file: File,
    printProperties: PrinterProperties,
    abandoned: () => boolean = () => false,
  ) {
    // An attempt the user has been told failed keeps running, but the card
    // and the job being watched may by now belong to a retry.
    const unlessAbandoned =
      <T,>(report: (value: T) => void) =>
      (value: T) => {
        if (!abandoned()) report(value)
      }

    await uploadAndPrintFile(
      {
        service: this.printService,
        accessToken: authStore.state.accessToken,
        printerId: this.selectedPrinter.id,
        isQueue: this.selectedPrinter.is_queue,
        properties: printProperties,
        pollIntervalMs: POLL_INTERVAL_MS,
        shouldContinue: () => !abandoned(),
      },
      file,
      {
        onPreparing: unlessAbandoned((value: boolean) => (this.preparingUpload = value)),
        onUploading: unlessAbandoned((value: boolean) => (this.uploading = value)),
        onJobId: unlessAbandoned((jobId: string) => (printStore.state.jobID = jobId)),
      },
    )
  }

  private validateFileType = async (name: string): Promise<boolean> => {
    const extension = name.split('.').pop() ?? ''
    this.fileExtension = extension.toLowerCase()

    return printStore.state.supportedFileExtensions.includes(`${this.fileExtension}`)
  }

  /**
   * What a dropdown should show: the current selection — restored from the last
   * print, or just made by the user — and otherwise the printer's own default.
   *
   * The fallbacks matter because a config may describe its default only by name
   * (`Default.Duplex`, `Default.Paper`, `Default.Tray`) without flagging the
   * matching entry, which is all these dropdowns had to go on before settings
   * were remembered.
   */
  private duplexPreSelection(): number | string | null {
    if (!this.selectedPrinter.id) return null

    const mode = Number(this.selectedProperties.duplexmode)
    if (mode) return mode

    switch (this.selectedPrinterConfig.Default?.Duplex) {
      case 'duplex_simplex':
        return i18next.t('printer_selection.duplex_none')
      case 'duplex_vertical':
        return i18next.t('printer_selection.duplex_long')
      case 'duplex_horizontal':
        return i18next.t('printer_selection.duplex_short')
      default:
        return null
    }
  }

  private paperPreSelection(): string | null {
    if (!this.selectedPrinter.id) return null
    if (this.selectedProperties.paper) return this.selectedProperties.paper

    const name = this.selectedPrinterConfig.Default?.Paper
    return name && this.selectedPrinterConfig.PaperFormats?.some((el) => el.Name.includes(name))
      ? name
      : null
  }

  private trayPreSelection(): string | null {
    if (!this.selectedPrinter.id) return null
    if (this.selectedProperties.trayname) return this.selectedProperties.trayname

    const name = this.selectedPrinterConfig.Default?.Tray
    return name && this.selectedPrinterConfig.Trays?.some((el) => el?.Name.includes(name))
      ? name
      : null
  }

  setDefaultPaperFormat() {
    let format: string
    const language = navigator.language

    if (language === 'en-US') {
      format = 'Letter'
    } else if (language === 'my') {
      format = 'Letter'
    } else {
      format = 'A4'
    }

    const matched = this.selectedPrinterConfig.PaperFormats?.find((el) => el.Name.includes(format))
    if (matched) {
      this.selectedProperties.paper = matched.Name
      this.selectedProperties.paperid = matched.Id
    } else {
      this.selectedProperties.paper = this.selectedPrinterConfig.PaperFormats?.[0]?.Name
      this.selectedProperties.paperid = this.selectedPrinterConfig.PaperFormats?.[0]?.Id
    }
    this.setPaperid()
  }

  private async processMultipleFiles(
    files: File[],
    printProperties: PrinterProperties,
    abandoned: () => boolean = () => false,
  ) {
    this.totalFiles = files.length
    this.currentFileIndex = 0
    this.failedFiles = []
    this.successfulFiles = []

    for (let i = 0; i < files.length; i++) {
      // The user has been told the print failed: send nothing further.
      if (abandoned()) return
      this.currentFileIndex = i
      const file = files[i]
      try {
        await this.processSingleFile(file, printProperties, abandoned)
        // The lists may by now be those of a retry.
        if (abandoned()) return
        this.successfulFiles.push(file.name)
      } catch {
        if (abandoned()) return
        this.failedFiles.push(file.name)
        // Continue with the next file
      }
    }
    if (abandoned()) return

    // Set UI state
    if (this.failedFiles.length === 0) {
      this.printSuccess = true
      this.partialSuccess = false
      this.printProcessing = false
    } else if (this.successfulFiles.length === 0) {
      this.printFailed = true
      this.partialSuccess = false
      this.printProcessing = false
    } else {
      this.printSuccess = true
      this.partialSuccess = true
      this.printProcessing = false
    }
  }

  /**
   *
   * Lifecycle methods
   *
   */

  /** Description... */
  async connectedCallback() {
    this.unsubscribeLanguage = subscribeToLanguageChange(this)
    this.printService = new EzpPrintService(this.redirectURI, this.clientID)
    this.unregisterFetchInterceptor = this.printService.registerFetchInterceptor()

    // Back on the page after a move, `ezp-printing` checks the session again
    // and may be waiting for the host's token. Loading with the token held
    // before that would fail, and leave the user with no printers.
    await pendingAuthCheck()?.catch((): void => undefined)

    try {
      // A missing display name must not stop the user from printing.
      await this.getUserInfo().catch(() => undefined)

      let printersLoaded = false
      try {
        const printers = await this.printService.getPrinterList(authStore.state.accessToken)
        // A failed request still resolves: the API answers with a `{code,
        // message}` body, which would survive `?? []` and break on `.some`.
        if (!Array.isArray(printers)) throw new Error('Unexpected printer list payload')
        this.printers = printers
        printersLoaded = true
      } catch {
        this.printers = []
      }

      if (!printersLoaded) {
        // Nothing is known about this user's printers, so the saved printer is
        // left untouched: treating it as gone would clear it from storage and
        // lose the settings that are only reachable through it.
        this.noPrinters = true
      } else {
        if (this.printers.length === 0) {
          this.noPrinters = true
        }

        this.selectInitialPrinter()

        // A printer carried over from a previous print, or the only one the
        // user has, needs its config before its properties can be offered.
        if (this.selectedPrinter.id != '') {
          await this.loadSelectedPrinterConfig()
        }
      }

      let supportedExtensionsLoaded = false
      try {
        const response = await (
          await this.printService.getConfig(authStore.state.accessToken)
        ).json()
        printStore.state.supportedFileExtensions = response.System.FILEEXT
        supportedExtensionsLoaded = true
      } catch {
        // Handled below: without the list, nothing can be validated against it.
      }

      try {
        await this.printService
          .getAllPrinterProperties(authStore.state.accessToken)
          .then((printerConfig: PrinterConfig[]) => {
            this.printerConfig = printerConfig
          })
      } catch {
        // Only used to describe other printers; the dialog works without it.
      }

      // Skipped when the list never arrived: every file would compare as
      // unsupported and the user would be told their document cannot be
      // printed when nothing is actually wrong with it.
      if (supportedExtensionsLoaded && this.files && this.files.length > 0) {
        // Validate all files
        const validationPromises = this.files.map((file) => this.validateFileType(file.name))
        const validationResults = await Promise.all(validationPromises)
        const allValid = validationResults.every((valid) => valid)
        this.notSupported = !allValid
      }
    } finally {
      // Whatever failed above, the dialog has to become usable: the loading
      // status carries no close button, so throwing out of here would strand
      // the user on "Loading My Printers…" with no way back.
      this.loading = false
    }
  }

  /**
   * Fetch the selected printer's capabilities and restore its saved settings.
   *
   * A failure drops the selection rather than keeping a printer the dialog
   * cannot describe: the options would stay disabled while Print stayed
   * enabled, so the job would go out with properties nothing has verified.
   * With no selection the user picks from the list, which fetches again.
   */
  private async loadSelectedPrinterConfig() {
    this.loadingPrinterConfig = true
    const printerId = this.selectedPrinter.id
    // Another printer picked while this one was loading: its own request
    // decides what happens next, and this answer is for nobody.
    const request = ++this.printerConfigRequest
    const superseded = () => request !== this.printerConfigRequest
    try {
      const data = await this.printService.getPrinterProperties(
        authStore.state.accessToken,
        printerId,
      )
      if (superseded()) return
      // An empty list or an error body leaves nothing to configure from.
      const config = data?.[0]
      if (!config) throw new Error('No properties returned for the selected printer')

      this.selectedPrinterConfig = config
      applySavedProperties(config, storage.getPrinterSettings(printerId), this.selectedProperties)
      this.setPaperid()

      if (this.selectedProperties.paper === '') {
        this.setDefaultPaperFormat()
      }
    } catch {
      if (superseded()) return
      this.selectedPrinter = { id: '', location: '', name: '', is_queue: false }
      // The dropdown already shows the printer that was just picked, and when
      // the request fails at once it never sees the selection change.
      await this.printerSelect?.clearSelection()
    } finally {
      if (!superseded()) this.loadingPrinterConfig = false
    }
  }

  componentDidRender() {
    if (!this.focusPrintAfterRender) return
    this.focusPrintAfterRender = false
    // Back to where the user was, rather than to the top of the host page.
    this.printButton?.focus()
  }

  disconnectedCallback() {
    this.unsubscribeLanguage?.()
    this.unregisterFetchInterceptor?.()
    this.unregisterFetchInterceptor = undefined
  }

  /**
   *
   * Render method
   *
   */

  /** Description shown while a print job is in progress. */
  private processingDescription(): string {
    if (this.preparingUpload) return i18next.t('printer_selection.prepare_upload')
    if (this.uploading) {
      // Surface the live blob-upload progress (reactive via the print store).
      const percent = Math.round(printStore.state.uploadProgress)
      const detail = this.totalFiles > 1 ? `${this.currentFileIndex + 1}/${this.totalFiles} · ` : ''
      return `${i18next.t('printer_selection.uploading')} (${detail}${percent}%)`
    }
    if (this.totalFiles > 1) {
      return `${i18next.t('printer_selection.print_processing')} (${this.currentFileIndex + 1}/${
        this.totalFiles
      })`
    }
    return i18next.t('printer_selection.print_processing')
  }

  /** Description for a successful pull-print (hub/queue printer). */
  private pullPrintSuccessDescription(): string {
    const base = i18next.t('printer_selection.pull_print_success')
    if (this.totalFiles <= 1) return base
    return this.failedFiles.length > 0
      ? `${base} (${this.successfulFiles.length}/${this.totalFiles} files)`
      : `${base} (${this.totalFiles} files)`
  }

  /** Description for a successful (possibly partial) direct print. */
  private printSuccessDescription(): string {
    const base = i18next.t('printer_selection.print_success')
    const files = i18next.t('printer_selection.files')
    if (this.totalFiles <= 1) return base
    return this.partialSuccess
      ? `${base} (${this.successfulFiles.length}/${this.totalFiles} ${files} - ${this.failedFiles.length} failed`
      : `${base} (${this.totalFiles} ${files})`
  }

  /**
   * True when an error is a polling-budget timeout rather than an outright
   * failure — the job may still be rendering/printing server-side (common for
   * large documents on direct printers), so it warrants a softer message.
   */
  private isTimeoutError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error)
    return message.includes('Exceeded max attempts') || message.includes('timed out')
  }

  /**
   * The single status card (if any) to show above the form. Replaces a deeply
   * nested 9-branch ternary; the order of checks is preserved.
   */
  private renderStatus() {
    if (this.printProcessing) {
      return (
        <ezp-status
          processing
          description={this.processingDescription()}
          instance="print-processing"
          cancel
        />
      )
    }
    if (this.selectedPrinter.is_queue && this.printSuccess) {
      return (
        <ezp-status
          icon="checkmark-alt"
          description={this.pullPrintSuccessDescription()}
          instance="print-success"
          close
        />
      )
    }
    if (this.printSuccess) {
      return (
        <ezp-status
          icon={this.partialSuccess ? 'exclamation-mark' : 'checkmark-alt'}
          description={this.printSuccessDescription()}
          subtext={
            this.partialSuccess ? undefined : i18next.t('printer_selection.print_success_sub')
          }
          instance="print-success"
          close
        />
      )
    }
    if (this.printTimedOut) {
      return (
        <ezp-status
          icon="exclamation-mark"
          description={i18next.t('printer_selection.print_timeout')}
          instance="print-timeout"
          close
          retry
        />
      )
    }
    if (this.printFailed) {
      return (
        <ezp-status
          icon="exclamation-mark"
          description={i18next.t('printer_selection.print_failed')}
          instance="print-failed"
          close
          retry
        />
      )
    }
    if (this.notSupported) {
      return (
        <ezp-status
          icon="exclamation-mark"
          description={i18next.t('printer_selection.not_supported')}
          instance="not-supported"
          retry
        />
      )
    }
    if (this.hubDriverError) {
      return (
        <ezp-status
          icon="exclamation-mark"
          description={i18next.t('printer_selection.print_failed')}
          instance="hub-driver-error"
          close
          retry
        />
      )
    }
    if (this.noPrinters) {
      return (
        <ezp-status
          icon="exclamation-mark"
          description={i18next.t('printer_selection.no_printers')}
          instance="no-printers"
          close
        />
      )
    }
    return null
  }

  render() {
    const fileNames =
      this.files && this.files.length > 0
        ? this.files.map((file) => file.name)
        : this.filename
          ? [this.filename]
          : []
    const fileCount = fileNames.length
    // A status card lies over the whole box. What is under it must be out of
    // reach of the keyboard and of assistive technology too, not only of the
    // pointer — otherwise Tab walks the covered form.
    const status = this.loading || this.printStopped ? null : this.renderStatus()
    const covered = Boolean(status)

    return this.loading ? (
      <ezp-status
        processing
        description={i18next.t('printer_selection.loading')}
        instance="loading"
      />
    ) : (
      <Host class={{ seamless: this.seamless }}>
        <div id="box" data-backdrop-surface>
          {status}
          {!this.hideheader && (
            <div id="header" inert={covered}>
              <div id="title">
                <ezp-label weight="heavy" text={i18next.t('printer_selection.print')} />
                {!this.notSupported && fileCount > 0 && (
                  <span id="files-badge">
                    {i18next.t('printer_selection.file_count', { count: fileCount })}
                  </span>
                )}
              </div>
              <div id="header-actions">
                {!this.hidemenu && (
                  <ezp-icon-button
                    level="tertiary"
                    icon="menu"
                    id="toggle-menu"
                    type="button"
                    onClick={this.handleUserMenu}
                  />
                )}
                <ezp-icon-button
                  level="tertiary"
                  icon="close"
                  id="close"
                  type="button"
                  onClick={this.handleCancel}
                />
              </div>
            </div>
          )}
          <div id="body" inert={covered}>
            {!this.notSupported && fileNames.length > 0 && (
              <div id="files-card">
                <div id="files">
                  <div id="files-list" onScroll={this.handleFilesScroll}>
                    {fileNames.map((name, index) => (
                      <div class="file-row" key={index}>
                        <ezp-icon name="file" class="file-row-icon" />
                        {/* The topmost row in view has the edge of the list
                            above it, so its tooltip opens downwards instead. */}
                        <ezp-file-name
                          name={name}
                          anchor="parent"
                          placement={index === this.firstVisibleFile ? 'bottom' : 'top'}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <ezp-label
              id="printer-caption"
              level="tertiary"
              weight="heavy"
              text={i18next.t('printer_selection.printer')}
            />
            <div id="printer-card">
              <ezp-select
                id="printer"
                ref={(select) => (this.printerSelect = select)}
                label={i18next.t('printer_selection.printer')}
                icon="printer"
                placeholder={
                  this.printers.length > 0
                    ? i18next.t('printer_selection.select_printer')
                    : i18next.t('printer_selection.no_printers')
                }
                toggleFlow="vertical"
                optionFlow="vertical"
                options={this.printers.map((printer) => ({
                  id: printer.id,
                  title: printer.name,
                  meta: printer.location !== '' ? printer.location : '',
                  type: 'printer',
                  is_queue: printer.is_queue,
                }))}
                preSelected={this.selectedPrinter.id ? this.selectedPrinter.name : null}
                disabled={!(this.printers.length > 0)}
              />
            </div>
            <div id="options">
              <ezp-stepper label={i18next.t('printer_selection.copies')} />
              <ezp-select
                label={i18next.t('printer_selection.color')}
                placeholder={i18next.t('printer_selection.select_color')}
                toggleFlow="horizontal"
                options={this.ColorOptions?.map((option) => ({
                  id: option.id,
                  title: option.title,
                  meta: '',
                  type: 'color',
                }))}
                preSelected={
                  this.selectedPrinter.id
                    ? this.selectedProperties.color
                      ? i18next.t('printer_selection.color_color')
                      : i18next.t('printer_selection.color_grayscale')
                    : null
                }
                disabled={!this.selectedPrinterConfig.ColorSupported}
              />
              <ezp-select
                label={i18next.t('printer_selection.duplex')}
                placeholder={i18next.t('printer_selection.select_duplex')}
                toggleFlow="horizontal"
                options={this.duplexOptions?.map((option) => ({
                  id: option.id,
                  title: option.title,
                  meta: '',
                  type: 'duplex',
                }))}
                preSelected={this.duplexPreSelection()}
                disabled={!this.selectedPrinterConfig.DuplexSupported}
              />
              <ezp-select
                label={i18next.t('printer_selection.size')}
                placeholder={i18next.t('printer_selection.select_size')}
                toggleFlow="horizontal"
                optionFlow="horizontal"
                options={
                  this.selectedPrinterConfig.PaperFormats &&
                  this.selectedPrinterConfig.PaperFormats.map((format) => ({
                    id: format.Id,
                    title: format.Name,
                    meta: `${format.XRes} x ${format.YRes}`,
                    type: 'format',
                  }))
                }
                preSelected={this.paperPreSelection()}
                disabled={!((this.selectedPrinterConfig.PaperFormats?.length ?? 0) > 0)}
              />
              {this.paperid == PAPER_ID ? (
                <>
                  <ezp-input
                    suffix="mm"
                    value={this.selectedProperties.paperwidth}
                    eventType="width"
                    type="number"
                    label={i18next.t('printer_selection.width')}
                  />
                  <ezp-input
                    suffix="mm"
                    value={this.selectedProperties.paperlength}
                    eventType="length"
                    type="number"
                    label={i18next.t('printer_selection.length')}
                  />
                </>
              ) : null}
              <ezp-select
                label={i18next.t('printer_selection.orientation')}
                placeholder={i18next.t('printer_selection.select_orientation')}
                toggleFlow="horizontal"
                options={this.selectedPrinterConfig.OrientationsSupported?.map(
                  (orientation, index) => ({
                    id: index + 1,
                    title: i18next.t(`printer_selection.orientation_${orientation}`),
                    meta: '',
                    type: 'orientation',
                  }),
                )}
                preSelected={this.selectedPrinter.id ? this.selectedProperties.orientation : null}
                disabled={!((this.selectedPrinterConfig.OrientationsSupported?.length ?? 0) > 0)}
              />
              <ezp-select
                label={i18next.t('printer_selection.quality')}
                placeholder={i18next.t('printer_selection.select_quality')}
                toggleFlow="horizontal"
                options={this.selectedPrinterConfig.Resolutions?.map((option, index) => ({
                  id: index,
                  title: option,
                  meta: '',
                  type: 'quality',
                }))}
                preSelected={
                  this.selectedPrinter.id
                    ? (this.selectedProperties.resolution as string) || null
                    : null
                }
                disabled={!((this.selectedPrinterConfig.Resolutions?.length ?? 0) > 0)}
              />
              {this.selectedPrinterConfig.Trays &&
              this.selectedPrinterConfig.Trays.length >= 1 &&
              this.selectedPrinterConfig.Trays[0] != null ? (
                <ezp-select
                  label={i18next.t('printer_selection.trays')}
                  placeholder={i18next.t('printer_selection.select_trays')}
                  toggleFlow="horizontal"
                  optionFlow="horizontal"
                  options={
                    this.selectedPrinterConfig.Trays && this.selectedPrinterConfig.Trays.length >= 1
                      ? this.selectedPrinterConfig.Trays.map((trays) => ({
                          title: trays.Name,
                          id: trays.Index,
                          meta: '',
                          type: 'tray',
                        }))
                      : undefined
                  }
                  preSelected={this.trayPreSelection()}
                />
              ) : null}
              <ezp-input
                suffix=""
                placeholder="1-2,4-5,8"
                value={this.selectedProperties.PageRanges}
                eventType="paper_ranges"
                type="text"
                label={i18next.t('printer_selection.page_ranges')}
              />
            </div>
          </div>
          <div id="footer" inert={covered}>
            <ezp-text-button
              type="button"
              level="secondary"
              onClick={this.handleCancel}
              label={i18next.t('button_actions.cancel')}
              class="action"
              id="cancel"
            />
            <button
              id="print"
              type="button"
              disabled={this.printDisabled}
              onClick={this.handlePrint}
              ref={(button) => (this.printButton = button)}
            >
              <ezp-icon name="printer" />
              <ezp-label weight="heavy" text={i18next.t('printer_selection.print')} />
            </button>
          </div>
          {!this.hidemenu && <ezp-user-menu open={this.userMenuOpen} name={this.userName} />}
        </div>
      </Host>
    )
  }
}
