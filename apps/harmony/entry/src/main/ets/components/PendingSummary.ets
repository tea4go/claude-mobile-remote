import type {
  AskUserQuestionPendingAction,
  Question,
  QuestionAnswer,
  QuestionOption,
  PendingAction,
  ToolApprovalPendingAction,
} from '../protocol/types'
import { BASE_FONT_SIZE_KEY, DEFAULT_BASE_FONT_SIZE, clampBaseFontSize, fontBase, fontCaption, fontH2, fontSub, fontTab } from '../ui/typography'

function findAnswerValues(
  questionAnswers: Array<QuestionAnswer>,
  questionId: string,
): Array<string> {
  for (let index = 0; index < questionAnswers.length; index += 1) {
    if (questionAnswers[index].questionId === questionId) {
      return questionAnswers[index].values
    }
  }
  return []
}

function isSelected(values: Array<string>, label: string): boolean {
  for (let index = 0; index < values.length; index += 1) {
    if (values[index] === label) {
      return true
    }
  }
  return false
}

function toggleMultiSelect(values: Array<string>, label: string): Array<string> {
  const next: Array<string> = []
  let found = false
  for (let index = 0; index < values.length; index += 1) {
    if (values[index] === label) {
      found = true
      continue
    }
    next.push(values[index])
  }
  if (!found) {
    next.push(label)
  }
  return next
}

function optionBackground(selected: boolean): Resource {
  return selected ? $r('app.color.surface_blue') : $r('app.color.page_bg')
}

@Component
export struct PendingSummary {
  @StorageProp(BASE_FONT_SIZE_KEY) baseFont: number = DEFAULT_BASE_FONT_SIZE
  @Prop @Watch('actionChanged') pendingAction: PendingAction | null = null
  @Prop questionAnswers: Array<QuestionAnswer> = []
  @Prop actionEnabled: boolean = false
  @Prop cancelAllowed: boolean = false
  @Prop answersReady: boolean = false
  @Prop showSubmit: boolean = true
  onAllowOnce: () => void = () => {}
  onAllowSession: () => void = () => {}
  onDeny: () => void = () => {}
  onQuestionAnswerChange: (questionId: string, values: Array<string>) => void = () => {}
  onSubmitAnswers: () => void = () => {}
  onCancelTurn: (requestId: string) => void = () => {}

  @State private current: number = 0
  private trackedActionId: string = ''

  private actionChanged(): void {
    const nextId = this.pendingAction?.actionId ?? ''
    if (nextId !== this.trackedActionId) {
      this.trackedActionId = nextId
      this.current = 0
    }
  }
  private toolApprovalAction(): ToolApprovalPendingAction | null {
    if (this.pendingAction !== null && this.pendingAction.kind === 'tool_approval') {
      return this.pendingAction
    }
    return null
  }

  private questionAction(): AskUserQuestionPendingAction | null {
    if (this.pendingAction !== null && this.pendingAction.kind === 'ask_user_question') {
      return this.pendingAction
    }
    return null
  }

  private actionTitle(): string {
    return this.toolApprovalAction() !== null ? '待处理事项' : '需要你的回答'
  }

  private cancelRequestId(): string {
    if (this.pendingAction === null) {
      return ''
    }
    return this.pendingAction.requestId
  }

  private hasToolApprovalAction(): boolean {
    return this.toolApprovalAction() !== null
  }

  private questionValues(questionId: string): Array<string> {
    return findAnswerValues(this.questionAnswers, questionId)
  }

  private optionSelected(questionId: string, label: string): boolean {
    return isSelected(this.questionValues(questionId), label)
  }

  @Builder
  private buildToolApproval(action: ToolApprovalPendingAction): void {
    Column({ space: 10 }) {
      Text('Claude 请求使用工具：' + action.toolName).fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).width('100%')
      if (action.preview.length > 0) {
        Text(action.preview)
          .fontSize(fontCaption(this.baseFont))
          .width('100%')
          .padding(10)
          .backgroundColor($r('app.color.surface'))
          .borderRadius(12)
      }

      Column({ space: 8 }) {
        Button('本次允许', { type: ButtonType.Normal }).width('100%').height(46).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor(Color.White).backgroundColor($r('app.color.primary_fill')).borderRadius(12)
          .enabled(this.actionEnabled)
          .onClick(() => {
            this.onAllowOnce()
          })

        if (action.allowSessionAvailable) {
          Button('本会话允许', { type: ButtonType.Normal }).width('100%').height(46).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.primary')).backgroundColor(Color.Transparent).border({ width: 1, color: $r('app.color.primary'), radius: 12 })
            .enabled(this.actionEnabled)
            .onClick(() => {
              this.onAllowSession()
            })
        }

        Button('拒绝', { type: ButtonType.Normal }).width('100%').height(46).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.danger')).backgroundColor(Color.Transparent).border({ width: 1, color: $r('app.color.danger'), radius: 12 })
          .enabled(this.actionEnabled)
          .onClick(() => {
            this.onDeny()
          })
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  @Builder
  private buildQuestion(question: Question): void {
    Column({ space: 6 }) {
      Text(question.question)
        .fontSize(fontH2(this.baseFont)).fontWeight(FontWeight.Medium).padding({ bottom: 4 })
        .width('100%')

      if (question.inputType === 'text') {
        TextInput({
          text: this.questionValues(question.questionId).length > 0 ? this.questionValues(question.questionId)[0] : '',
          placeholder: '输入你的回答',
        })
          .fontSize(fontBase(this.baseFont)).placeholderFont({ size: fontBase(this.baseFont) })
          .enabled(this.actionEnabled)
          .onChange((value: string) => {
            this.onQuestionAnswerChange(question.questionId, [value])
          })
          .width('100%')
      } else {
        ForEach(question.options, (option: QuestionOption, index: number) => {
          Row({ space: 10 }) {
            Text(question.multiSelect ? (this.optionSelected(question.questionId, option.label) ? '✓' : '') : String(index + 1))
              .fontSize(fontCaption(this.baseFont)).fontWeight(FontWeight.Medium).width(24).height(24).textAlign(TextAlign.Center).margin({ top: 4 })
              .fontColor(this.optionSelected(question.questionId, option.label) ? Color.White : $r('app.color.text'))
              .backgroundColor(this.optionSelected(question.questionId, option.label) ? $r('app.color.primary_fill') : question.multiSelect ? $r('app.color.surface') : $r('app.color.surface_subtle'))
              .border({ width: question.multiSelect ? 1 : 0, color: $r('app.color.border'), radius: 6 })
            Column({ space: 4 }) {
              Text(option.label).fontSize(fontBase(this.baseFont)).lineHeight(`${Math.round(clampBaseFontSize(this.baseFont) * 1.5)}vp`).fontWeight(FontWeight.Medium).width('100%')
              if (option.description.length > 0) { Text(option.description).fontSize(fontSub(this.baseFont)).opacity(0.7).width('100%') }
            }.layoutWeight(1).alignItems(HorizontalAlign.Start)
          }
          .padding(10)
          .width('100%')
          .alignItems(VerticalAlign.Top)
          .backgroundColor(optionBackground(this.optionSelected(question.questionId, option.label)))
          .border(this.optionSelected(question.questionId, option.label)
            ? { width: 1, radius: 10, color: $r('app.color.primary') }
            : {
              width: { bottom: index < question.options.length - 1 && !this.optionSelected(question.questionId, question.options[index + 1].label) ? 1 : 0 },
              radius: 0,
              color: $r('app.color.border'),
            })
          .onClick(() => {
            if (!this.actionEnabled) {
              return
            }
            if (question.multiSelect) {
              this.onQuestionAnswerChange(
                question.questionId,
                toggleMultiSelect(this.questionValues(question.questionId), option.label),
              )
              return
            }
            this.onQuestionAnswerChange(question.questionId, [option.label])
            const ask = this.questionAction()
            if (ask !== null && this.current < ask.questions.length - 1) {
              this.current += 1
            }
          })
        }, (option: QuestionOption) => option.label)
      }
    }
    .width('100%')
    .alignItems(HorizontalAlign.Start)
  }

  build() {
    Column({ space: 12 }) {
      if (this.pendingAction !== null) {
        if (this.hasToolApprovalAction()) {
          this.buildToolApproval(this.toolApprovalAction() as ToolApprovalPendingAction)
        } else {
          Scroll() {
            Row({ space: 14 }) {
              ForEach((this.questionAction() as AskUserQuestionPendingAction).questions, (question: Question, index: number) => {
                Text(question.header || String(index + 1)).fontSize(fontTab(this.baseFont)).padding(8).fontWeight(this.current === index ? FontWeight.Medium : FontWeight.Normal)
                  .fontColor(this.current === index ? $r('app.color.primary') : $r('app.color.text_secondary'))
                  .border({ width: { bottom: 2 }, color: this.current === index ? $r('app.color.primary') : Color.Transparent })
                  .onClick(() => { this.current = index })
              }, (question: Question) => question.questionId)
            }
          }.scrollable(ScrollDirection.Horizontal).width('100%').align(Alignment.Start)
          ForEach((this.questionAction() as AskUserQuestionPendingAction).questions, (question: Question, index: number) => {
            if (index === this.current) { this.buildQuestion(question) }
          }, (question: Question) => question.questionId)

          if (this.showSubmit) {
          Button('提交回答', { type: ButtonType.Normal }).width('100%').height(46).fontSize(fontBase(this.baseFont)).fontWeight(FontWeight.Medium).fontColor($r('app.color.primary')).backgroundColor(Color.Transparent).border({ width: 1, color: $r('app.color.primary'), radius: 12 })
            .enabled(this.actionEnabled && this.answersReady)
            .onClick(() => {
              this.onSubmitAnswers()
            })
          }
        }
      }
    }
    .id('pending-summary')
    .padding(0)
    .width('100%')
    .alignItems(HorizontalAlign.Start)
    .backgroundColor($r('app.color.page_bg'))
    .borderRadius(12)
  }
}
