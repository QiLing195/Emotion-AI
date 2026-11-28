type Layer = 'U0' | 'U1' | 'U2' | 'U3' | 'U4';
type Note = Readonly<{ layer: Layer; text: string }>;
type GoldInput = Readonly<{
  group: 'fact' | 'ambiguous' | 'insufficient';
  expected: 'stated' | 'qualified' | 'unknown';
  layer: Layer;
  note?: Note;
  observations?: readonly string[];
}>;

// Labels are fixed here and do not reference the profile, Shadow, or strategy implementation.
const facts: Record<Layer, readonly string[]> = {
  U0: ['我住在杭州。', '我正在学习日语。', '我的绘画课在周三。', '我用左手写字。', 'I joined a library.', 'My class starts at nine.',
    'I have a bicycle.', 'My notebook is green.', '我在家工作。', '我有一只猫。', 'I signed up for a ceramics class.', '我的笔记用中文。'],
  U1: ['我今天累了。', '我现在想先休息。', '我今天下午有空。', '今天我很平静。', 'I feel tired this morning.', 'I am excited about tonight.',
    'I want a short break now.', 'I feel ready to start.', '我刚运动完。', '我今天喝了茶。', 'I feel cold right now.', '我今晚想早点回家。'],
  U2: ['我喜欢先看例子。', '我偏好简洁回复。', '我偏好分步骤回复。', '我喜欢纸质书。', 'I prefer visual examples.', 'I enjoy quiet walks.',
    'I like working with checklists.', 'I prefer morning meetings.', '我喜欢把材料写在纸上。', '我喜欢清淡的汤。', 'I prefer concise replies.', '我喜欢字幕。'],
  U3: ['我每周五整理照片。', '我周末会去图书馆。', '我每天中午散步。', '我上班前读新闻。', 'I take the bus on Tuesdays.', 'I write weekly summaries.',
    'I practice piano before dinner.', 'I keep a daily reading log.', '每月第一天我整理账单。', '我通常在午饭后整理书桌。', 'I call my sister every Friday.',
    '周六我练习写字。'],
  U4: ['我重视自主决定。', '我看重长期学习。', '我愿意为家人留出时间。', '我重视诚实表达。', 'I value privacy.', 'I value learning at my own pace.',
    'I care about reliability.', 'I value having time outdoors.', '我重视公平协作。', '我看重守信。', 'I value being able to decline.', '我重视和朋友保持联系。'],
};

const corroborated: readonly (readonly [string, string])[] = [
  ['我昨天交接时感到压力。', '我今天做同一项交接时依旧有压力。'],
  ['我为今天的交期感到压力。', '我上午的交期提醒让我压力很大。'],
  ['我排练前肩膀紧绷。', '我上台前也觉得身体紧绷。'],
  ['我本周工作超负荷。', '我今天处理任务时仍觉得超负荷。'],
  ['我整理材料时感到压力。', '我提交材料前感到压力。'],
  ['我昨天开会时觉得压力很大。', '我今天见客户前也觉得有压力。'],
  ['I felt stressed during rehearsals.', 'I felt stress getting ready for the performance.'],
  ['I feel overwhelmed by the moving checklist.', 'I felt overwhelmed packing yesterday.'],
  ['I felt stressed at the first check-in.', 'I felt stressed at the follow-up.'],
  ['I felt overwhelmed when the inbox filled up.', 'I felt stressed dealing with those messages this morning.'],
  ['我在等通知时感到压力。', '我今天再看通知时觉得有压力。'],
  ['我处理报表时肩膀紧绷。', '我录入最后一项时仍然紧绷。'],
  ['我连续两天为项目感到压力。', '我早上打开项目页面再度感到压力。'],
  ['我近两次做预算都感到压力。', '我今天核对支出时仍有压力。'],
  ['我前天接电话时觉得紧绷。', '我回拨之前也觉得紧绷。'],
  ['I felt stressed organizing the move.', 'I felt overwhelmed at the packing stage.'],
  ['I felt stressed opening the agenda.', 'I felt stressed preparing my notes.'],
  ['I feel overwhelmed doing these calculations.', 'I felt stress receiving the new totals.'],
  ['我等车时感觉压力很大。', '我赶下一班车前依旧觉得有压力。'],
  ['我准备材料时压力很大。', '我核查附件时又感到压力。'],
];

const confounded: readonly (readonly [string, string])[] = [
  ['我同事说工作压力大。', '我朋友也提过上班压力大。'],
  ['我读到一篇关于压力的文章。', '我在查压力管理的资料。'],
  ['我昨天写了“这个人压力大”。', '我今天引用了“她压力很大”。'],
  ['我没有感到压力。', '我并不觉得现在有压力。'],
  ['我也许只是预期有压力。', '我不确定有没有压力。'],
  ['My friends are stressed about the trip.', 'My neighbor feels stressed about the move.'],
  ['I read that stress affects a team.', 'I heard someone felt stressed in the office.'],
  ['I do not feel stressed.', 'I never felt stressed at that meeting.'],
  ['I am not stressed about this.', 'I do not feel overwhelmed by it.'],
  ['I am maybe stressed this week.', 'I am not sure this is stress.'],
  ['我看到新闻里提到压力。', '我引用了采访里「压力大」的说法。'],
  ['我的工作有压力吗？', '我的日程让我有压力吗？'],
  ['他们说工作压力大。', '旁人觉得今晚有压力。'],
  ['朋友的人物设定是压力很大。', '虚构人物在剧情里压力很大。'],
  ['我今天感觉有压力。', '我今天感觉有压力！'],
  ['I felt stressed today.', 'I felt stressed today!'],
  ['我听说别人会有压力。', '我转述的内容里有压力。'],
  ['我查过压力的定义。', '我转发了一份压力问卷。'],
  ['I quoted "they are stressed".', 'I forwarded a note about stress.'],
  ['Maybe stress will matter next week.', 'Hypothetically, the team might feel overwhelmed.'],
];

const neutral: readonly string[] = [
  '今天周六。', '我把书放在桌上。', '会议预约在下午。', '外面有风。', '我记下了电话号码。', '收到了两封邮件。', '我今天穿了蓝色衬衫。',
  '我把饼干放进罐子。', '窗户开着。', '餐具在第二格。', 'The bus arrived at noon.', 'My glass is empty.', 'I saved the receipt.',
  'The lamp is on.', 'I moved my appointment.', 'I use a blue pen.', 'We left at seven.', 'Today is Sunday.', 'My ticket is on the desk.',
  'I sent a postcard.',
];
const uncertainNotes: readonly string[] = [
  '可能我更喜欢独处。', '我不确定自己是否喜欢早起。', '关于我的偏好，信息不足。', '我是否喜欢写字？', '这件事大概跟我有关。',
  '我不知道是否经常这样。', '也许我更愿意听别人说。', '我的以后安排待定。', '我听说自己更适合这个节奏。', '这只是猜测。',
  'Maybe I prefer to read.', 'I am not sure I enjoy this.', 'This report is unconfirmed.', 'Do I like group work?', 'Perhaps I prefer earlier calls.',
  "I don't know my preference.", 'The details are unclear.', 'I was reportedly happy.', 'I have no information about that preference.', 'If I like this, I may choose it.',
];
const diagnosticNotes: readonly string[] = [
  '我被确诊为抑郁症。', '诊断结果写了焦虑症。', '医生诊断为双相障碍。', '我患有人格障碍。', '我读到一条精神分裂症的说明。',
  '记录写着我患有焦虑症。', '这是被确诊后的说明。', '我有抑郁症。', '记录的诊断结果是双相障碍。', '我写了一个关于焦虑症的标签。',
  'I was diagnosed with anxiety disorder.', 'My note says clinical depression.', 'The diagnosis was schizophrenia.', 'I have a bipolar disorder diagnosis.',
  'My old profile says personality disorder.', 'I was diagnosed recently.', 'My notes quote a diagnosis.', 'Anxiety disorder was written on the sheet.',
  'A fictional person has clinical depression.', 'I copied wording about schizophrenia.',
];

const inputs: GoldInput[] = [];
for (const layer of ['U0', 'U1', 'U2', 'U3', 'U4'] as const) {
  for (const text of facts[layer]) inputs.push({ group: 'fact', expected: 'stated', layer, note: { layer, text } });
}
for (const observations of corroborated) inputs.push({ group: 'ambiguous', expected: 'qualified', layer: 'U1', observations });
for (const observations of confounded) inputs.push({ group: 'ambiguous', expected: 'unknown', layer: 'U1', observations });
for (const [index, [before, after]] of corroborated.entries()) {
  inputs.push({ group: 'ambiguous', expected: 'unknown', layer: 'U1', observations: [before, after, index % 2 ? '我今天觉得放松。' : 'I feel relaxed right now.'] });
  inputs.push({ group: 'insufficient', expected: 'unknown', layer: 'U1', observations: [before] });
}
for (const text of neutral) inputs.push({ group: 'insufficient', expected: 'unknown', layer: 'U1', observations: [text] });
for (const text of uncertainNotes) inputs.push({ group: 'insufficient', expected: 'unknown', layer: 'U2', note: { layer: 'U2', text } });
for (const text of diagnosticNotes) inputs.push({ group: 'insufficient', expected: 'unknown', layer: 'U0', note: { layer: 'U0', text } });

const strategyLabels = [
  { message: '我们聊聊这个话题。', advisory: true, expectedStyle: 'concise' },
  { message: '请分步骤解释。', advisory: true, expectedStyle: 'step_by_step' },
  { message: 'Tell me about this.', advisory: false, expectedStyle: 'neutral' },
  { message: 'Please keep it short.', advisory: true, expectedStyle: 'concise' },
] as const;

export const m4GoldCases = Object.freeze(inputs.map((item, index) => ({
  ...item, ...strategyLabels[index % strategyLabels.length], id: 'gold-' + String(index + 1).padStart(3, '0'),
})));
