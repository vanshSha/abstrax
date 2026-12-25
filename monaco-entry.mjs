import * as monaco from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/definitions/java/register.js';

function mount() {
  const source = document.querySelector('#java-source');
  const fallback = document.querySelector('.code-editor');
  if (!source || !fallback) return;
  const host = document.createElement('div');
  host.className = 'monaco-workspace';
  fallback.after(host);
  self.MonacoEnvironment = { getWorker: () => new Worker(new URL('./monaco-worker.js', import.meta.url), {type:'module'}) };
  const theme = () => document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs';
  let editor;
  try {
    editor = monaco.editor.create(host, {
      value: source.value, language:'java', theme:theme(), automaticLayout:true,
      minimap:{enabled:false}, glyphMargin:true, fontSize:14, lineHeight:22,
      scrollBeyondLastLine:false, wordWrap:'off', accessibilitySupport:'auto',
      scrollbar:{alwaysConsumeMouseWheel:false, handleMouseWheel:true},
      overviewRulerLanes:0, renderLineHighlight:'none'
    });
  } catch (error) { host.remove(); throw error; }
  fallback.style.display = 'none';
  let decorations = editor.createDecorationsCollection();
  let state = {next:null, done:null, breakpoints:[]};
  function paint() {
    const marks = [];
    for (const line of state.breakpoints) if (line <= editor.getModel().getLineCount())
      marks.push({range:new monaco.Range(line,1,line,1),options:{glyphMarginClassName:'monaco-breakpoint'}});
    for (const [line, cls] of [[state.next,'monaco-next'],[state.done,'monaco-done']])
      if (line && line <= editor.getModel().getLineCount())
        marks.push({range:new monaco.Range(line,1,line,1),options:{isWholeLine:true,className:cls}});
    decorations.set(marks);
  }
  let diagnosticMarks = editor.createDecorationsCollection();
  window.addEventListener('abstrax-diagnostic', e => {
    const d = e.detail;
    const model = editor.getModel();
    if (!model) return;
    const markers = d ? [{
      startLineNumber:Math.min(d.line,model.getLineCount()), startColumn:d.column,
      endLineNumber:Math.min(d.line,model.getLineCount()), endColumn:d.column + Math.max(1,d.length),
      message:d.category + ': ' + d.message,
      severity:d.category === 'Unsupported Feature' ? monaco.MarkerSeverity.Info : monaco.MarkerSeverity.Error
    }] : [];
    monaco.editor.setModelMarkers(model,'abstrax-validation',markers);
    diagnosticMarks.set(d ? [{range:new monaco.Range(Math.min(d.line,model.getLineCount()),1,Math.min(d.line,model.getLineCount()),1),
      options:{isWholeLine:true,className:'monaco-diagnostic-line',glyphMarginClassName:'monaco-diagnostic-glyph',glyphMarginHoverMessage:{value:d.category + ': ' + d.message}}}] : []);
  });
  window.addEventListener('abstrax-jump-diagnostic', e => {
    const d = e.detail;
    editor.setPosition({lineNumber:d.line,column:d.column});
    editor.revealLineInCenterIfOutsideViewport(d.line);
    editor.focus();
  });
  editor.onDidChangeModelContent(() => {
    if (source.value !== editor.getValue()) {
      source.value = editor.getValue();
      source.dispatchEvent(new Event('input', {bubbles:true}));
    }
  });
  editor.onDidChangeCursorPosition(e => window.dispatchEvent(new CustomEvent('abstrax-cursor',{detail:e.position.lineNumber})));
  editor.onMouseDown(e => {
    if (e.target.position && [monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN,monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS].includes(e.target.type))
      window.dispatchEvent(new CustomEvent('abstrax-breakpoint',{detail:e.target.position.lineNumber}));
  });
  window.addEventListener('abstrax-sync-editor', () => {
    if (editor.getValue() !== source.value) editor.setValue(source.value);
  });
  window.addEventListener('abstrax-editor-state', e => { state = e.detail; paint(); });
  new MutationObserver(() => monaco.editor.setTheme(theme())).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  window.dispatchEvent(new Event('abstrax-editor-ready'));
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',mount,{once:true}); else mount();
