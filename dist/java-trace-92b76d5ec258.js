"use strict";
class JavaDiagnostic extends Error {
    constructor(diagnostic) {
        super(diagnostic.message);
        this.diagnostic = diagnostic;
    }
}
function diagnostic(category, title, message, line, column, length = 1, suggestion) {
    throw new JavaDiagnostic({ category, title, message, line, column, length, suggestion });
}
const locations = new WeakMap();
const integerConstants = { MAX_VALUE: 2147483647, MIN_VALUE: -2147483648 };
const MAX_ARRAY_LENGTH = 1000;
function isIntegerConstant(expr) {
    return expr.kind === 'member' && expr.object.kind === 'name' && expr.object.name === 'Integer' &&
        Object.prototype.hasOwnProperty.call(integerConstants, expr.name);
}
const stringMethods = {
    length: { args: [], result: 'int' }, charAt: { args: ['int'], result: 'char' },
    substring: { args: ['int', 'int'], result: 'String' }, indexOf: { args: ['String'], result: 'int' },
    equals: { args: ['String'], result: 'boolean' }
};
function tokenize(source) {
    const tokens = [];
    const rule = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\[btnfr'"\\])'|[A-Za-z_$][\w$]*|\d+|==|!=|<=|>=|&&|\|\||\+\+|--|\+=|-=|\*=|\/=|%=|->|[{}()[\];:,.=+\-*/%!<>]/y;
    let offset = 0;
    let line = 1;
    let column = 1;
    while (offset < source.length) {
        rule.lastIndex = offset;
        const text = rule.exec(source)?.[0];
        if (source.startsWith('/*', offset) && !source.slice(offset + 2).includes('*/'))
            diagnostic('Lexical Error', 'Unfinished comment', 'This block comment is missing its closing */.', line, column, 2, 'Close the comment with */.');
        if (!text) {
            const quote = source[offset] === '"' || source[offset] === "'";
            diagnostic('Lexical Error', quote ? 'Invalid or unfinished literal' : 'Invalid character', quote ? 'This string or character literal is unfinished or contains an invalid escape.' : 'This character is not recognized by the Java lexer.', line, column, 1, quote ? 'Check the closing quote and escape sequences.' : undefined);
        }
        if (text.startsWith('"')) {
            const invalid = /\\([^btnfr"'\\])/g.exec(text);
            if (invalid)
                diagnostic('Lexical Error', 'Invalid escape', 'This escape sequence is not supported in a Java string literal.', line, column + invalid.index, 2, 'Use a valid Java escape sequence.');
        }
        if (!/^\s|^\/[/\*]/.test(text))
            tokens.push({ text, line, column });
        const parts = text.split('\n');
        if (parts.length > 1) {
            line += parts.length - 1;
            column = parts[parts.length - 1].length + 1;
        }
        else
            column += text.length;
        offset += text.length;
    }
    tokens.push({ text: '', line, column });
    return tokens;
}
class Parser {
    constructor(tokens) {
        this.tokens = tokens;
        this.index = 0;
    }
    get token() { return this.tokens[this.index]; }
    take() {
        if (!this.token.text)
            this.fail('Unexpected end of code.');
        return this.tokens[this.index++];
    }
    accept(text) {
        if (this.token.text !== text)
            return false;
        this.index++;
        return true;
    }
    expect(text) {
        if (this.accept(text))
            return;
        const previous = this.tokens[this.index - 1];
        if (text === ';' && previous && (this.token.line > previous.line || !this.token.text || this.token.text === '}'))
            diagnostic('Syntax Error', 'Missing semicolon', 'Expected `;` after the statement.', previous.line, previous.column + previous.text.length, 1, 'Add a semicolon at the end of the statement.');
        if (text === ';' && previous && /^[\w$]+$/.test(this.token.text) && /^[\w$]+$/.test(previous.text))
            diagnostic('Syntax Error', 'Missing operator', 'Expected an operator between `' + previous.text + '` and `' + this.token.text + '`.', this.token.line, this.token.column, this.token.text.length, 'Insert the intended operator between the values.');
        this.fail('Expected `' + text + '`.');
    }
    fail(message) { return diagnostic('Syntax Error', 'Invalid Java structure', message, this.token.line, this.token.column, Math.max(1, this.token.text.length)); }
    name() {
        if (!/^[A-Za-z_$][\w$]*$/.test(this.token.text))
            this.fail('Expected an identifier.');
        return this.take().text;
    }
    type() {
        const type = this.name();
        if (!this.accept('['))
            return type;
        this.expect(']');
        return type + '[]';
    }
    modifiers() {
        let isStatic = false;
        while (['public', 'private', 'protected', 'static'].includes(this.token.text)) {
            if (this.take().text === 'static')
                isStatic = true;
        }
        return isStatic;
    }
    program() {
        const classes = new Map();
        while (this.token.text) {
            this.modifiers();
            this.expect('class');
            const name = this.name();
            const definition = { name, fields: new Map(), methods: [] };
            if (classes.has(name))
                this.fail('Duplicate class ' + name + '.');
            classes.set(name, definition);
            this.expect('{');
            while (!this.accept('}')) {
                const isStatic = this.modifiers();
                const line = this.token.line;
                const type = this.type();
                const member = type === name && this.token.text === '(' ? '<init>' : this.name();
                if (this.accept('(')) {
                    const params = [];
                    const paramTypes = [];
                    if (!this.accept(')')) {
                        do {
                            paramTypes.push(this.type());
                            params.push(this.name());
                        } while (this.accept(','));
                        this.expect(')');
                    }
                    const body = this.statement();
                    if (body.kind !== 'block')
                        this.fail('Expected a method block.');
                    definition.methods.push({ returnsVoid: type === 'void' || member === '<init>', name: member, params, paramTypes, returnType: type, body, line, static: isStatic });
                }
                else {
                    if (isStatic)
                        diagnostic('Unsupported Feature', 'Static fields', 'Static fields are not supported in this visualizer subset.', line, 1);
                    const expr = this.accept('=') ? this.initializer(type) : undefined;
                    this.expect(';');
                    if (definition.fields.has(member))
                        diagnostic('Semantic Error', 'Duplicate field', 'The field `' + member + '` is already declared.', line, 1);
                    definition.fields.set(member, { type, expr });
                }
            }
        }
        return classes;
    }
    statement() {
        const line = this.token.line;
        if (this.accept('{')) {
            const body = [];
            while (!this.accept('}'))
                body.push(this.statement());
            return { kind: 'block', line, body };
        }
        if (this.accept('break')) {
            this.expect(';');
            return { kind: 'break', line };
        }
        if (this.accept('switch')) {
            this.expect('(');
            const selector = this.expression();
            this.expect(')');
            this.expect('{');
            const cases = [];
            let hasDefault = false;
            while (!this.accept('}')) {
                let labels;
                if (this.accept('case')) {
                    labels = [];
                    do {
                        const label = this.expression();
                        if (label.kind !== 'literal' && !(label.kind === 'unary' && label.op === '-' && label.expr.kind === 'literal'))
                            this.fail('Use a constant number or string in a case label.');
                        labels.push(label);
                    } while (this.accept(','));
                }
                else if (this.accept('default')) {
                    if (hasDefault)
                        this.fail('Duplicate default.');
                    hasDefault = true;
                    labels = null;
                }
                else
                    this.fail('Expected case or default.');
                const arrow = this.accept('->');
                if (!arrow)
                    this.expect(':');
                const body = [];
                while (!['case', 'default', '}'].includes(this.token.text)) {
                    if (!this.token.text)
                        this.fail('Unfinished switch.');
                    body.push(this.statement());
                    if (arrow)
                        break;
                }
                cases.push({ labels, arrow, body });
            }
            return { kind: 'switch', line, selector, cases };
        }
        if (this.token.text === 'if' || this.token.text === 'while') {
            const kind = this.take().text;
            this.expect('(');
            const condition = this.expression();
            this.expect(')');
            const body = this.statement();
            const otherwise = kind === 'if' && this.accept('else') ? this.statement() : undefined;
            return { kind, line, condition, body, otherwise };
        }
        if (this.accept('for')) {
            this.expect('(');
            const init = this.simple();
            const condition = this.token.text === ';' ? { kind: 'literal', value: true } : this.expression();
            this.expect(';');
            const update = this.token.text === ')' ? { kind: 'literal', value: null } : this.expression();
            this.expect(')');
            return { kind: 'for', line, init, condition, update, body: this.statement() };
        }
        if (this.accept('return')) {
            const expr = this.token.text === ';' ? undefined : this.expression();
            this.expect(';');
            return { kind: 'return', line, expr };
        }
        return this.simple();
    }
    initializer(type) {
        if (type.endsWith('[]') && this.accept('{'))
            return this.arrayItems(type.slice(0, -2));
        return this.expression();
    }
    arrayItems(type) {
        const items = [];
        if (!this.accept('}')) {
            do {
                if (this.token.text === '}')
                    break;
                items.push(this.expression());
            } while (this.accept(','));
            this.expect('}');
        }
        return { kind: 'array', type, items };
    }
    simple() {
        const line = this.token.line;
        const identifier = (text) => /^[A-Za-z_$][\w$]*$/.test(text);
        const next = this.tokens[this.index + 1]?.text ?? '';
        const arrayType = next === '[' && this.tokens[this.index + 2]?.text === ']' &&
            identifier(this.tokens[this.index + 3]?.text ?? '');
        if (identifier(this.token.text) && (identifier(next) || arrayType)) {
            const type = this.type();
            const name = this.name();
            const expr = this.accept('=') ? this.initializer(type) : undefined;
            this.expect(';');
            return { kind: 'declare', line, type, name, expr };
        }
        const expr = this.token.text === ';' ? undefined : this.expression();
        this.expect(';');
        return { kind: 'expr', line, expr };
    }
    args() {
        const args = [];
        if (!this.accept(')')) {
            do {
                args.push(this.expression());
            } while (this.accept(','));
            this.expect(')');
        }
        return args;
    }
    expression(min = 1) {
        const start = this.token;
        const op = this.token.text;
        if ([';', ')', ']', '}', ',', ''].includes(op))
            diagnostic('Syntax Error', 'Missing value', 'Expected a value' + (this.tokens[this.index - 1]?.text ? ' after `' + this.tokens[this.index - 1].text + '`' : '') + '.', start.line, start.column);
        let left;
        if (['!', '-', '+', '++', '--'].includes(op)) {
            this.take();
            left = { kind: 'unary', op, expr: this.expression(9) };
        }
        else if (this.accept('new')) {
            const name = this.name();
            if (this.accept('[')) {
                if (this.accept(']')) {
                    this.expect('{');
                    left = this.arrayItems(name);
                }
                else {
                    const size = this.expression();
                    this.expect(']');
                    left = { kind: 'array', type: name, size };
                }
            }
            else {
                this.expect('(');
                left = { kind: 'new', name, args: this.args() };
            }
        }
        else if (this.accept('(')) {
            left = this.expression();
            this.expect(')');
        }
        else if (/^\d+$/.test(op)) {
            this.take();
            const value = Number(op);
            if (value > 2147483647)
                this.fail('Only 32-bit int literals are supported.');
            left = { kind: 'literal', value };
        }
        else if (op.startsWith("'")) {
            this.take();
            const content = op.slice(1, -1);
            const escapes = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', "'": "'", '"': '"', '\\': '\\' };
            const value = content.startsWith('\\') ? escapes[content[1]] : content;
            left = { kind: 'literal', value, sourceText: op };
        }
        else if (op.startsWith('"')) {
            this.take();
            const escapes = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', "'": "'", '\\': '\\' };
            left = { kind: 'literal', value: op.slice(1, -1).replace(/\\(.)/g, (_, ch) => escapes[ch]) };
        }
        else if (['true', 'false', 'null'].includes(op)) {
            this.take();
            left = { kind: 'literal', value: op === 'null' ? null : op === 'true' };
        }
        else
            left = { kind: 'name', name: this.name() };
        for (;;) {
            if (this.accept('[')) {
                const index = this.expression();
                this.expect(']');
                left = { kind: 'index', object: left, index };
            }
            else if (this.accept('.'))
                left = { kind: 'member', object: left, name: this.name() };
            else if (this.accept('('))
                left = { kind: 'call', target: left, args: this.args() };
            else if (this.accept('++'))
                left = { kind: 'unary', op: 'post++', expr: left };
            else if (this.accept('--'))
                left = { kind: 'unary', op: 'post--', expr: left };
            else
                break;
        }
        const precedence = new Map(Object.entries({ '=': 1, '+=': 1, '-=': 1, '*=': 1, '/=': 1, '%=': 1, '||': 2, '&&': 3, '==': 4, '!=': 4, '<': 5, '>': 5, '<=': 5, '>=': 5, '+': 6, '-': 6, '*': 7, '/': 7, '%': 7 }));
        for (;;) {
            const operator = this.token.text;
            const rank = precedence.get(operator) ?? 0;
            if (rank < min)
                break;
            this.take();
            left = { kind: 'binary', op: operator, left, right: this.expression(rank === 1 ? rank : rank + 1) };
        }
        locations.set(left, start);
        return left;
    }
}
function validateProgram(classes, source) {
    const lines = source.split('\n');
    const primitive = new Set(['int', 'boolean', 'char', 'String', 'void']);
    function fail(category, title, message, line, word = '', suggestion) {
        const text = lines[line - 1] ?? '';
        const column = word ? Math.max(0, text.indexOf(word)) + 1 : Math.max(1, text.search(/\S/) + 1);
        return diagnostic(category, title, message, line, column, Math.max(1, word.length), suggestion);
    }
    function known(type, line) {
        const base = type.replace(/\[\]$/, '');
        if (!primitive.has(base) && !classes.has(base))
            fail('Reference Error', 'Unknown type', 'The type `' + base + '` could not be found.', line, base);
        if (type === 'void[]')
            fail('Type Error', 'Invalid array type', 'An array cannot contain void values.', line, 'void');
    }
    function compatible(expected, actual) {
        return expected === actual || (actual === 'null' && !['int', 'boolean', 'char', 'void'].includes(expected)) ||
            (expected === 'int' && actual === 'char');
    }
    function assign(expected, actual, line, word) {
        if (!compatible(expected, actual))
            fail('Type Error', 'Incompatible types', (actual === 'String' ? 'A String value' : 'A value of type ' + actual) + ' cannot be assigned to ' + expected + '.', line, word);
    }
    for (const owner of classes.values()) {
        for (const [name, field] of owner.fields)
            known(field.type, 1);
        for (const method of owner.methods) {
            known(method.returnType, method.line);
            method.paramTypes.forEach(t => known(t, method.line));
            const scopes = [new Map(method.params.map((p, i) => [p, method.paramTypes[i]]))];
            function lookup(name, line) {
                if (name === 'this') {
                    if (method.static)
                        fail('Semantic Error', 'Invalid this reference', 'this cannot be used in a static method.', line, name);
                    return owner.name;
                }
                for (let i = scopes.length - 1; i >= 0; i--)
                    if (scopes[i].has(name))
                        return scopes[i].get(name);
                const field = owner.fields.get(name);
                if (field && !method.static)
                    return field.type;
                return fail('Reference Error', 'Unknown variable', 'The variable `' + name + '` has not been declared.', line, name, 'Declare the variable before using it.');
            }
            function type(expr, line) {
                switch (expr.kind) {
                    case 'literal': return expr.sourceText?.startsWith("'") ? 'char' : expr.value === null ? 'null' :
                        typeof expr.value === 'number' ? 'int' : typeof expr.value === 'boolean' ? 'boolean' : 'String';
                    case 'name': return lookup(expr.name, line);
                    case 'array':
                        known(expr.type, line);
                        if (expr.size)
                            assign('int', type(expr.size, line), line, '[');
                        expr.items?.forEach(item => assign(expr.type, type(item, line), line, '{'));
                        {
                            const requested = expr.items?.length ??
                                (expr.size?.kind === 'literal' && typeof expr.size.value === 'number' ? expr.size.value : undefined);
                            if (requested !== undefined && (requested < 0 || requested > MAX_ARRAY_LENGTH))
                                fail('Array Limit Error', 'Array length exceeds limit', 'Requested array length: ' + requested.toLocaleString('en-US') +
                                    '. Maximum supported array length: ' + MAX_ARRAY_LENGTH.toLocaleString('en-US') + '.', line, String(requested), 'Use a smaller array for this browser-based visualization.');
                        }
                        return expr.type + '[]';
                    case 'index': {
                        const t = type(expr.object, line);
                        if (!t.endsWith('[]'))
                            fail('Type Error', 'Not an array', 'Only arrays can be indexed.', line, '[');
                        assign('int', type(expr.index, line), line, '[');
                        return t.slice(0, -2);
                    }
                    case 'member': {
                        if (isIntegerConstant(expr))
                            return 'int';
                        const t = type(expr.object, line);
                        if (t.endsWith('[]') && expr.name === 'length')
                            return 'int';
                        const field = classes.get(t)?.fields.get(expr.name);
                        if (!field)
                            return fail('Reference Error', 'Unknown field', 'The field `' + expr.name + '` was not found on ' + t + '.', line, expr.name);
                        return field.type;
                    }
                    case 'new': {
                        const cls = classes.get(expr.name);
                        if (!cls)
                            return fail('Reference Error', 'Unknown class', 'The class `' + expr.name + '` could not be found.', line, expr.name);
                        checkCall(cls, '<init>', expr.args, line, true);
                        return cls.name;
                    }
                    case 'call': {
                        const t = expr.target;
                        if (t.kind === 'member' && t.object.kind === 'member' && t.object.name === 'out' &&
                            t.object.object.kind === 'name' && t.object.object.name === 'System' && ['print', 'println'].includes(t.name)) {
                            if (expr.args.length > 1 || (t.name === 'print' && !expr.args.length))
                                fail('Argument Error', 'Incorrect argument count', 'This print method expects ' + (t.name === 'print' ? 'one argument.' : 'at most one argument.'), line, t.name);
                            expr.args.forEach(a => type(a, line));
                            return 'void';
                        }
                        if (t.kind === 'name')
                            return checkCall(owner, t.name, expr.args, line, method.static);
                        if (t.kind === 'member') {
                            const staticOwner = t.object.kind === 'name' ? classes.get(t.object.name) : undefined;
                            const receiverType = staticOwner?.name ?? type(t.object, line);
                            if (receiverType === 'String' && !stringMethods[t.name]) {
                                const receiverText = t.object.kind === 'name' ? t.object.name : 'this String';
                                return fail('Unsupported Feature', 'Unsupported String method', 'The expression `' + receiverText + '.' + t.name + '(' +
                                    expr.args.map(arg => arg.kind === 'literal' ? String(arg.value) : arg.kind === 'name' ? arg.name : '…').join(', ') +
                                    ')` is valid Java, but this String method is not currently supported.', line, t.name, 'Use the supported Java subset for this visualization.');
                            }
                            if (receiverType === 'String') {
                                const signature = stringMethods[t.name];
                                if (expr.args.length !== signature.args.length)
                                    fail('Argument Error', 'Incorrect argument count', 'String.' + t.name + ' expects ' + signature.args.length + ' arguments.', line, t.name);
                                expr.args.forEach((arg, i) => {
                                    const actual = type(arg, line);
                                    if (!compatible(signature.args[i], actual))
                                        fail('Argument Error', 'Incorrect argument type', 'Argument ' + (i + 1) + ' must be ' + signature.args[i] + '.', line, t.name);
                                });
                                return signature.result;
                            }
                            const cls = staticOwner ?? classes.get(receiverType);
                            if (!cls)
                                return fail('Reference Error', 'Unknown method', 'This method could not be found.', line, t.name);
                            return checkCall(cls, t.name, expr.args, line, !!staticOwner);
                        }
                        return fail('Semantic Error', 'Invalid method call', 'This expression cannot be called as a method.', line);
                    }
                    case 'unary': {
                        const t = type(expr.expr, line);
                        if (expr.op === '!') {
                            assign('boolean', t, line, '!');
                            return 'boolean';
                        }
                        if (t !== 'int' && t !== 'char')
                            fail('Type Error', 'Invalid operand', 'This operator requires a numeric value.', line, expr.op.replace('post', ''));
                        if (expr.op.includes('++') || expr.op.includes('--'))
                            lvalue(expr.expr, line);
                        return 'int';
                    }
                    case 'binary': {
                        const a = type(expr.left, line), b = type(expr.right, line), op = expr.op;
                        if (['=', '+=', '-=', '*=', '/=', '%='].includes(op)) {
                            lvalue(expr.left, line);
                            if (op === '+=' && a === 'String')
                                return a;
                            assign(a, b, line, op);
                            return a;
                        }
                        if (['&&', '||'].includes(op)) {
                            assign('boolean', a, line, op);
                            assign('boolean', b, line, op);
                            return 'boolean';
                        }
                        if (['==', '!='].includes(op)) {
                            if (!compatible(a, b) && !compatible(b, a))
                                fail('Type Error', 'Incomparable types', 'These values cannot be compared.', line, op);
                            return 'boolean';
                        }
                        if (op === '+' && (a === 'String' || b === 'String'))
                            return 'String';
                        if (!['int', 'char'].includes(a) || !['int', 'char'].includes(b))
                            fail('Type Error', 'Invalid operands', 'This operator requires numeric values.', line, op);
                        return ['<', '>', '<=', '>='].includes(op) ? 'boolean' : 'int';
                    }
                }
            }
            function lvalue(expr, line) {
                if (!['name', 'member', 'index'].includes(expr.kind))
                    fail('Semantic Error', 'Invalid assignment', 'The left side must be a variable, field or array cell.', line);
            }
            function checkCall(cls, name, args, line, staticOnly) {
                const actual = args.map(a => type(a, line));
                const methods = cls.methods.filter(m => m.name === name && (!staticOnly || m.static || name === '<init>'));
                if (name === '<init>' && !methods.length && !args.length)
                    return cls.name;
                if (!methods.length)
                    return fail('Reference Error', 'Unknown method', 'The method `' + name + '` was not found in ' + cls.name + '.', line, name === '<init>' ? cls.name : name);
                const count = methods.filter(m => m.params.length === args.length);
                if (!count.length)
                    return fail('Argument Error', 'Incorrect argument count', 'No matching method accepts ' + args.length + ' arguments.', line, name);
                const match = count.find(m => m.paramTypes.every((t, i) => compatible(t, actual[i])));
                if (!match)
                    return fail('Argument Error', 'Incorrect argument types', 'The argument types do not match the method parameters.', line, name);
                return name === '<init>' ? cls.name : match.returnType;
            }
            function statement(s, loop = 0) {
                const line = s.line;
                switch (s.kind) {
                    case 'block':
                        scopes.push(new Map());
                        s.body.forEach(c => statement(c, loop));
                        scopes.pop();
                        break;
                    case 'declare':
                        known(s.type, line);
                        if (scopes.some(scope => scope.has(s.name)))
                            fail('Semantic Error', 'Duplicate variable', 'The variable `' + s.name + '` is already declared.', line, s.name);
                        if (s.expr)
                            assign(s.type, type(s.expr, line), line, s.name);
                        scopes[scopes.length - 1].set(s.name, s.type);
                        break;
                    case 'expr':
                        if (s.expr) {
                            if (!['call', 'new', 'unary', 'binary'].includes(s.expr.kind))
                                fail('Semantic Error', 'Invalid statement', 'This expression cannot be used as a statement.', line);
                            type(s.expr, line);
                        }
                        break;
                    case 'return':
                        if (s.expr)
                            assign(method.returnType, type(s.expr, line), line, 'return');
                        else if (method.returnType !== 'void' && method.name !== '<init>')
                            fail('Type Error', 'Missing return value', 'This method must return ' + method.returnType + '.', line, 'return');
                        break;
                    case 'if':
                    case 'while':
                        assign('boolean', type(s.condition, line), line, '(');
                        statement(s.body, loop + (s.kind === 'while' ? 1 : 0));
                        if (s.otherwise)
                            statement(s.otherwise, loop);
                        break;
                    case 'for':
                        scopes.push(new Map());
                        statement(s.init, loop);
                        assign('boolean', type(s.condition, line), line, '(');
                        type(s.update, line);
                        statement(s.body, loop + 1);
                        scopes.pop();
                        break;
                    case 'switch':
                        type(s.selector, line);
                        scopes.push(new Map());
                        s.cases.forEach(c => { c.labels?.forEach(e => type(e, line)); c.body.forEach(b => statement(b, loop + 1)); });
                        scopes.pop();
                        break;
                    case 'break':
                        if (!loop)
                            fail('Semantic Error', 'Invalid break', 'break must be inside a loop or switch.', line, 'break');
                        break;
                }
            }
            statement(method.body);
        }
    }
}
// Symbolic upper bounds for a deliberately small set of recognizable control-flow patterns.
function analyzeComplexity(classes, entry) {
    const constant = { n: 0, log: 0, exp: false };
    const linear = { n: 1, log: 0, exp: false };
    const logarithmic = { n: 0, log: 1, exp: false };
    const exponential = { n: 0, log: 0, exp: true };
    const reasons = new Set(), limitations = new Set(), inputs = new Set();
    const loopKinds = new Set();
    let auxiliary = constant;
    let recursive = false;
    let allocations = 0;
    let uncertainTime = false, uncertainSpace = false;
    const max = (a, b) => a.exp !== b.exp ? (a.exp ? a : b) :
        a.n !== b.n ? (a.n > b.n ? a : b) : a.log >= b.log ? a : b;
    const mul = (a, b) => ({ n: a.n + b.n, log: a.log + b.log, exp: a.exp || b.exp });
    function format(c) {
        if (c.exp)
            return 'O(2ⁿ)';
        if (!c.n && !c.log)
            return 'O(1)';
        const power = c.n === 0 ? '' : c.n === 1 ? 'n' : c.n === 2 ? 'n²' : c.n === 3 ? 'n³' : 'n^' + c.n;
        const log = c.log === 0 ? '' : c.log === 1 ? 'log n' : '(log n)^' + c.log;
        return 'O(' + [power, log].filter(Boolean).join(' ') + ')';
    }
    function text(e) {
        if (e.kind === 'name')
            return e.name;
        if (e.kind === 'member')
            return text(e.object) + '.' + e.name;
        if (e.kind === 'literal')
            return String(e.value);
        return '';
    }
    function size(e) {
        if (!e)
            return undefined;
        if (e.kind === 'literal' && typeof e.value === 'number')
            return constant;
        const name = text(e);
        if (name && (/^(n|size|length|len|m|.*\.length)$/i.test(name) || e.kind === 'name')) {
            inputs.add(name);
            return linear;
        }
        return undefined;
    }
    function unknown(message) { uncertainTime = true; limitations.add(message); }
    function updateKind(e, induction) {
        if (!e || !induction)
            return;
        if (e.kind === 'unary' && (e.expr.kind !== 'name' || e.expr.name !== induction))
            return;
        if (e.kind === 'binary' && (e.left.kind !== 'name' || e.left.name !== induction))
            return;
        if (e.kind === 'unary' && /^(post)?(\+\+|--)$/.test(e.op))
            return 'linear';
        if (e.kind === 'binary') {
            if (['+=', '-='].includes(e.op) && e.right.kind === 'literal' && typeof e.right.value === 'number' && e.right.value > 0)
                return 'linear';
            if (['*=', '/='].includes(e.op) && e.right.kind === 'literal' && typeof e.right.value === 'number' && e.right.value > 1)
                return 'logarithmic';
            if (e.op === '=' && e.right.kind === 'binary' && e.right.right.kind === 'literal' &&
                typeof e.right.right.value === 'number' && e.right.right.value > 0) {
                if (e.right.left.kind !== 'name' || e.right.left.name !== induction)
                    return;
                if (['+', '-'].includes(e.right.op))
                    return 'linear';
                if (['*', '/'].includes(e.right.op) && e.right.right.value > 1)
                    return 'logarithmic';
            }
        }
    }
    function lastUpdate(s, induction) {
        if (s.kind === 'expr' && updateKind(s.expr, induction))
            return s.expr;
        if (s.kind === 'block') {
            for (let i = s.body.length - 1; i >= 0; i--) {
                const update = lastUpdate(s.body[i], induction);
                if (update)
                    return update;
            }
        }
    }
    let selfCalls = 0, recursionKind;
    let selfName = '', selfParam = '';
    const visiting = new Set();
    const methods = Array.from(classes.values()).flatMap(c => c.methods);
    function expression(e, nesting) {
        if (!e)
            return constant;
        switch (e.kind) {
            case 'literal':
            case 'name': return constant;
            case 'member': return expression(e.object, nesting);
            case 'index': return max(expression(e.object, nesting), expression(e.index, nesting));
            case 'unary': return expression(e.expr, nesting);
            case 'binary': return max(expression(e.left, nesting), expression(e.right, nesting));
            case 'array': {
                allocations++;
                const allocation = e.items ? (e.items.length ? constant : constant) : size(e.size);
                if (!allocation) {
                    uncertainSpace = true;
                    limitations.add('Array size could not be inferred.');
                }
                else {
                    auxiliary = max(auxiliary, mul(nesting, allocation));
                    reasons.add('Array allocation uses ' + format(allocation) + ' space for its elements.');
                    if (nesting.n || nesting.log) {
                        uncertainSpace = true;
                        limitations.add('Allocation lifetimes inside loops are not known.');
                    }
                }
                let cost = expression(e.size, nesting);
                for (const item of e.items ?? [])
                    cost = max(cost, expression(item, nesting));
                return max(cost, allocation ?? constant);
            }
            case 'new':
                allocations++;
                if (classes.get(e.name)?.methods.some(m => m.name === '<init>')) {
                    unknown('Constructor work is not included in the estimate.');
                    uncertainSpace = true;
                }
                auxiliary = max(auxiliary, nesting);
                if (nesting.n || nesting.log) {
                    uncertainSpace = true;
                    limitations.add('Object lifetimes inside loops are not known.');
                }
                for (const arg of e.args)
                    expression(arg, nesting);
                return constant;
            case 'call': {
                let cost = constant;
                for (const arg of e.args)
                    cost = max(cost, expression(arg, nesting));
                const name = e.target.kind === 'name' ? e.target.name : '';
                const target = text(e.target);
                if (target === 'System.out.println' || target === 'System.out.print')
                    return cost;
                if (name && name === selfName) {
                    selfCalls++;
                    const arg = e.args[0];
                    const kind = arg?.kind === 'binary' && arg.left.kind === 'name' && arg.left.name === selfParam &&
                        arg.right.kind === 'literal' && typeof arg.right.value === 'number' && arg.right.value > 0 ?
                        (arg.op === '-' ? 'linear' : arg.op === '/' && arg.right.value > 1 ? 'logarithmic' : 'unknown') : 'unknown';
                    recursionKind = recursionKind && recursionKind !== kind ? 'unknown' : kind;
                    return cost;
                }
                if (name) {
                    const matches = methods.filter(m => m.name === name);
                    if (matches.length === 1 && !visiting.has(matches[0]))
                        return max(cost, methodCost(matches[0], nesting));
                }
                unknown('A method call could not be analyzed reliably.');
                uncertainSpace = true;
                return cost;
            }
        }
    }
    function statement(s, nesting) {
        switch (s.kind) {
            case 'block': return s.body.reduce((a, b) => max(a, statement(b, nesting)), constant);
            case 'declare':
            case 'expr':
            case 'return': return expression(s.expr, nesting);
            case 'break': return constant;
            case 'if': return max(expression(s.condition, nesting), max(statement(s.body, nesting), s.otherwise ? statement(s.otherwise, nesting) : constant));
            case 'switch': return s.cases.reduce((a, c) => max(a, c.body.reduce((b, x) => max(b, statement(x, nesting)), constant)), expression(s.selector, nesting));
            case 'for':
            case 'while': {
                const cond = s.condition;
                const induction = cond.kind === 'binary' && cond.left.kind === 'name' ? cond.left.name : undefined;
                const update = s.kind === 'for' ? s.update : lastUpdate(s.body, induction);
                const kind = updateKind(update, induction);
                let bound;
                if (cond.kind === 'binary' && ['<', '<=', '>', '>=', '!='].includes(cond.op)) {
                    const right = size(cond.right);
                    const init = s.kind === 'for' && s.init.kind === 'declare' ? s.init.expr : undefined;
                    const reverse = ['>', '>='].includes(cond.op) && cond.right.kind === 'literal';
                    bound = reverse ? size(init) : right;
                    if (bound && kind === 'logarithmic' && bound.n)
                        bound = logarithmic;
                }
                if (!kind || !bound) {
                    unknown('A loop bound or update could not be inferred.');
                    bound = constant;
                }
                else {
                    const label = !bound.n && !bound.log ? 'constant' : kind === 'logarithmic' ? 'logarithmic' : 'linear';
                    loopKinds.add(label);
                    reasons.add('Line ' + s.line + ' has a ' + label + ' loop' + (label === 'constant' ? '.' : ' over ' + [...inputs].slice(-1)[0] + '.'));
                }
                const body = statement(s.body, mul(nesting, bound));
                if ((nesting.n || nesting.log) && (bound.n || bound.log))
                    reasons.add('The inner loop at line ' + s.line + ' repeats for each outer iteration.');
                return max(s.kind === 'for' ? statement(s.init, nesting) : constant, mul(bound, body));
            }
        }
    }
    function methodCost(method, nesting) {
        const oldName = selfName, oldParam = selfParam, oldCalls = selfCalls, oldKind = recursionKind;
        selfName = method.name;
        selfParam = method.params[0] ?? '';
        selfCalls = 0;
        recursionKind = undefined;
        visiting.add(method);
        const beforeAllocations = allocations;
        let cost = statement(method.body, nesting);
        if (selfCalls) {
            recursive = true;
            if (selfParam)
                inputs.add(selfParam);
            if (allocations !== beforeAllocations) {
                uncertainSpace = true;
                limitations.add('Allocation lifetimes across recursive calls are not known.');
            }
            if (recursionKind === 'linear' && selfCalls === 1) {
                cost = mul(linear, cost);
                auxiliary = max(auxiliary, linear);
                reasons.add('A recursive call reduces its argument by a fixed amount, so the call stack grows linearly.');
            }
            else if (recursionKind === 'logarithmic' && selfCalls === 1) {
                cost = mul(logarithmic, cost);
                auxiliary = max(auxiliary, logarithmic);
                reasons.add('A recursive call divides its argument, giving logarithmic stack depth.');
            }
            else if (recursionKind === 'linear' && selfCalls === 2 && cost.n === 0 && cost.log === 0) {
                cost = exponential;
                auxiliary = max(auxiliary, linear);
                reasons.add('Two recursive calls per level give an exponential upper bound and linear stack depth.');
            }
            else {
                unknown('The recursive recurrence could not be solved reliably.');
                uncertainSpace = true;
            }
        }
        visiting.delete(method);
        selfName = oldName;
        selfParam = oldParam;
        selfCalls = oldCalls;
        recursionKind = oldKind;
        return cost;
    }
    const main = entry.methods.find(m => m.name === 'main' && m.static);
    if (!main)
        return { confidence: 'Incomplete analysis', reasons: [], limitations: ['No entry point was found.'] };
    const cost = methodCost(main, constant);
    if (!inputs.size && (cost.n || cost.log || cost.exp))
        limitations.add('Input size could not be inferred by name. Growth uses a symbolic input size n.');
    if (!reasons.size)
        reasons.add('The analyzed statements use a fixed amount of work and storage.');
    if (recursive)
        limitations.add('Recursive bounds assume the argument approaches a base case.');
    const confidence = uncertainTime || uncertainSpace ? 'Incomplete analysis' : inputs.size || recursive ? 'Estimated' : 'High confidence';
    return {
        time: uncertainTime ? undefined : format(cost),
        space: uncertainSpace ? undefined : format(auxiliary),
        auxiliary: uncertainSpace ? undefined : format(auxiliary),
        input: inputs.size ? (inputs.size === 1 && inputs.has('n') ? 'n' : [...inputs].slice(0, 4).join(', ') + ' → n') : undefined,
        loopGrowth: loopKinds.size ? [...loopKinds].join(', ') : undefined,
        confidence, reasons: [...reasons].slice(0, 8), limitations: [...limitations]
    };
}
const TRACE_STEP_LIMIT = 100000;
const TRACE_CHUNK_SIZE = 512;
class TraceLimitReached extends Error {
}
function traceJava(source, emitSteps) {
    const steps = [];
    const frames = [];
    const calls = [];
    const heap = new Map();
    const arrays = new Map();
    let heapId = 0;
    let accesses = [];
    const nextId = () => ++heapId;
    let frameId = 0;
    let output = '';
    let line = 1;
    const loops = [];
    const activeIterations = [];
    function recordChange(expr, frame, before, after) {
        const active = activeIterations[activeIterations.length - 1];
        if (!active || active.frameId !== frame.id)
            return;
        active.row.changes.push({ expression: expressionText(expr).slice(0, 120), before: show(before).slice(0, 120), after: show(after).slice(0, 120), loopUpdate: active.updating });
    }
    function show(value) {
        if (typeof value === 'object' && value !== null) {
            const type = arrays.has(value.ref) ? arrays.get(value.ref).type + '[]' : heap.get(value.ref).owner.name;
            return type + ' #' + value.ref;
        }
        return typeof value === 'string' ? JSON.stringify(value) : String(value);
    }
    let executedLine = null;
    let explanation = null;
    let evaluation = null;
    let evaluationExplanation = null;
    const stringOperations = [];
    function stringIndexError(expr, message) {
        const token = locations.get(expr);
        return diagnostic('Runtime Error', 'String index out of bounds', message, token?.line ?? line, token?.column ?? 1);
    }
    function recordString(expr, operation, inputs, result, message) {
        const token = locations.get(expr);
        stringOperations.push({ operation, expression: expressionText(expr).slice(0, 240),
            line: token?.line ?? line, column: token?.column ?? 1,
            inputs: inputs.map(value => show(value).slice(0, 180)), result: show(result).slice(0, 180), explanation: message });
    }
    const breakSignal = Symbol('break');
    function expressionText(expr) {
        if (!expr)
            return '';
        switch (expr.kind) {
            case 'literal': return expr.sourceText ?? (typeof expr.value === 'string' ? JSON.stringify(expr.value) : String(expr.value));
            case 'name': return expr.name;
            case 'member': return expressionText(expr.object) + '.' + expr.name;
            case 'index': return expressionText(expr.object) + '[' + expressionText(expr.index) + ']';
            case 'array': return 'new ' + expr.type + '[' + expressionText(expr.size) + ']' +
                (expr.items ? ' {' + expr.items.map(expressionText).join(', ') + '}' : '');
            case 'call': return expressionText(expr.target) + '(' + expr.args.map(expressionText).join(', ') + ')';
            case 'new': return 'new ' + expr.name + '(' + expr.args.map(expressionText).join(', ') + ')';
            case 'unary': return expr.op.startsWith('post') ? expressionText(expr.expr) + expr.op.slice(4) : expr.op + expressionText(expr.expr);
            case 'binary': {
                const part = (child) => child.kind === 'binary' ? '(' + expressionText(child) + ')' : expressionText(child);
                return part(expr.left) + ' ' + expr.op + ' ' + part(expr.right);
            }
        }
    }
    // Read simple targets without evaluating code or causing side effects.
    function peek(expr, frame) {
        if (!expr)
            return undefined;
        if (expr.kind === 'name') {
            for (let i = frame.scopes.length - 1; i >= 0; i--) {
                if (frame.scopes[i].has(expr.name))
                    return show(frame.scopes[i].get(expr.name));
            }
            if (frame.self && object(frame.self).fields.has(expr.name))
                return show(object(frame.self).fields.get(expr.name));
        }
        if (expr.kind === 'member' && expr.object.kind === 'name') {
            const receiver = expr.object.name === 'this' ? frame.self : undefined;
            if (receiver && typeof receiver === 'object') {
                const fields = object(receiver).fields;
                if (fields.has(expr.name))
                    return show(fields.get(expr.name));
            }
        }
        return undefined;
    }
    function describe(expr, frame, at, previous) {
        const text = expressionText(expr).slice(0, 240);
        if (expr?.kind === 'unary' && ['post--', '--', 'post++', '++'].includes(expr.op)) {
            const decrement = expr.op.includes('--');
            const post = expr.op.startsWith('post');
            return {
                line: at, operation: (post ? 'Post-' : 'Pre-') + (decrement ? 'decrement' : 'increment'),
                expression: text, previous, updated: peek(expr.expr, frame),
                explanation: (decrement ? 'Decreases' : 'Increases') + ' the value of ' + expressionText(expr.expr) + ' by 1.' +
                    (post ? ' The expression uses the old value.' : ' The expression uses the new value.')
            };
        }
        if (expr?.kind === 'binary' && ['=', '+=', '-=', '*=', '/=', '%='].includes(expr.op)) {
            return { line: at, operation: 'Assignment', expression: text, previous, updated: peek(expr.left, frame),
                explanation: 'Updates ' + expressionText(expr.left) + ' using ' + expressionText(expr.right) + '.' };
        }
        if (expr?.kind === 'call') {
            const target = expressionText(expr.target);
            const printing = target === 'System.out.print' || target === 'System.out.println';
            return { line: at, operation: printing ? 'Console output' : 'Method call', expression: text,
                explanation: printing ? 'Writes the supplied value to the console.' + (target.endsWith('println') ? ' Then starts a new line.' : '') : 'Calls ' + target + ' with the supplied arguments.' };
        }
        return { line: at, operation: 'Expression', expression: text || '—', explanation: 'Evaluates the expression.' };
    }
    function memoryValue(value) {
        return { text: show(value).slice(0, 180), ...(typeof value === 'object' && value !== null ? { ref: value.ref } : {}) };
    }
    function memorySnapshot() {
        const snapshot = {
            frames: frames.map(frame => {
                const locals = new Map();
                if (frame.self)
                    locals.set('this', frame.self);
                frame.scopes.slice(1).forEach(scope => scope.forEach((value, name) => locals.set(name, value)));
                return { id: frame.id, label: frame.label,
                    args: frame.params.map(name => [name, memoryValue(frame.scopes[0].get(name))]),
                    locals: Array.from(locals, ([name, value]) => [name, memoryValue(value)]) };
            }).reverse(),
            heap: [
                ...Array.from(heap, ([id, entry]) => ({ id, type: entry.owner.name,
                    fields: Array.from(entry.fields, ([name, value]) => [name, memoryValue(value)]) })),
                ...Array.from(arrays, ([id, entry]) => ({ id, type: entry.type + '[]',
                    cells: Array.from({ length: entry.length }, (_, i) => memoryValue(entry.cells.get(String(i)))) }))
            ].sort((a, b) => a.id - b.id),
            accesses
        };
        accesses = [];
        return snapshot;
    }
    function snapshot(at, before = false) {
        if (steps.length >= TRACE_STEP_LIMIT)
            throw new TraceLimitReached();
        line = at;
        if (!before && stringOperations.length) {
            explanation = { ...(explanation ?? { line: at, operation: 'String operation', expression: '', explanation: 'Evaluates a String operation.' }),
                stringOperations: stringOperations.splice(0) };
        }
        const frame = frames[frames.length - 1];
        const locals = new Map();
        if (frame?.self)
            locals.set('this', frame.self);
        frame?.scopes.forEach(scope => scope.forEach((value, name) => locals.set(name, value)));
        steps.push({
            before, memory: memorySnapshot(),
            conditionEvaluation: explanation === evaluationExplanation ? evaluation : null,
            explanation, line, executedLine, nextLine: before ? at : null, variables: Array.from(locals, ([name, value]) => [name, show(value).slice(0, 180)]),
            stack: frames.map(active => {
                const localValues = new Map();
                if (active.self)
                    localValues.set('this', active.self);
                active.scopes.slice(1).forEach(scope => scope.forEach((value, name) => localValues.set(name, value)));
                return {
                    id: active.id,
                    label: active.label,
                    args: active.params.map(name => [name, show(active.scopes[0].get(name))]),
                    locals: Array.from(localValues, ([name, value]) => [name, show(value)])
                };
            }).reverse(),
            heap: Array.from(heap, ([id, object]) => object.owner.name + ' #' + id + ' { ' +
                Array.from(object.fields, ([name, value]) => name + ' = ' + show(value).slice(0, 120)).join(', ') + ' }'),
            output
        });
        // Keep the recorded explanation immutable without repeating its operations on later steps.
        if (explanation?.stringOperations) {
            const { stringOperations: _recorded, ...rest } = explanation;
            explanation = rest;
        }
        if (steps.length % TRACE_CHUNK_SIZE === 0)
            emitSteps?.(steps.slice(-TRACE_CHUNK_SIZE));
        if (steps.length === TRACE_STEP_LIMIT)
            throw new TraceLimitReached();
    }
    const integer = (value) => {
        // Java promotes a char to its unsigned UTF-16 code unit in integer contexts.
        if (typeof value === 'string' && value.length === 1)
            return value.charCodeAt(0);
        if (typeof value !== 'number')
            throw Error('Expected an int.');
        return value;
    };
    const bool = (value) => {
        if (typeof value !== 'boolean')
            throw Error('Expected a boolean condition.');
        return value;
    };
    const initial = (type) => type === 'int' ? 0 : type === 'boolean' ? false : type === 'char' ? '\0' : null;
    function object(value) {
        if (!value || typeof value !== 'object')
            throw Error('Expected an object reference.');
        const instance = heap.get(value.ref);
        if (!instance)
            throw Error('Expected an object, received an array.');
        return instance;
    }
    function array(value) {
        if (!value || typeof value !== 'object' || !arrays.has(value.ref))
            throw Error('Expected an array reference.');
        return { id: value.ref, ...arrays.get(value.ref) };
    }
    try {
        if (source.length > 12000)
            diagnostic('Execution Limit Error', 'Source size limit', 'Paste up to 12,000 characters.', 1, 1);
        let tokens = tokenize(source);
        const imported = tokens.find(t => t.text === 'import' || t.text === 'package');
        if (imported)
            diagnostic('Unsupported Feature', 'Package or import declaration', 'Package and import declarations are not supported in this visualizer subset.', imported.line, imported.column, imported.text.length, 'Remove the declaration if the example does not need it.');
        const unsupported = tokens.find(t => ['interface', 'enum', 'record', 'extends', 'implements', 'try', 'catch', 'throw', 'synchronized', 'double', 'float', 'long', 'short', 'byte', 'final'].includes(t.text));
        if (unsupported)
            diagnostic('Unsupported Feature', 'Java feature outside the subset', 'The visualizer does not currently support `' + unsupported.text + '`.', unsupported.line, unsupported.column, unsupported.text.length);
        if (tokens.length === 1)
            diagnostic('Syntax Error', 'Empty source', 'Enter Java code to visualize.', 1, 1);
        const isClass = tokens.some(t => t.text === 'class');
        if (!isClass) {
            const eof = tokens.pop();
            const prefix = tokenize('class Main { static void main(String[] args) {').slice(0, -1).map(t => ({ ...t, line: 1, column: 1 }));
            const suffix = ['}', '}'].map(text => ({ text, line: eof.line, column: eof.column }));
            tokens = [...prefix, ...tokens, ...suffix, eof];
        }
        const classes = new Parser(tokens).program();
        validateProgram(classes, source);
        const entry = Array.from(classes.values()).find(owner => owner.methods.some(method => method.name === 'main' && method.static && method.params.length === 1));
        if (!entry)
            diagnostic('Semantic Error', 'Missing entry point', 'Add a static main(String[] args) method.', 1, 1, 1, 'Declare a main method to run the program.');
        function slot(expr, frame) {
            if (expr.kind === 'name') {
                for (let i = frame.scopes.length - 1; i >= 0; i--) {
                    if (frame.scopes[i].has(expr.name))
                        return [frame.scopes[i], expr.name];
                }
                if (frame.self && object(frame.self).fields.has(expr.name))
                    return [object(frame.self).fields, expr.name];
                throw Error('Unknown variable ' + expr.name + '.');
            }
            if (expr.kind === 'index') {
                const entry = array(evaluate(expr.object, frame));
                const index = integer(evaluate(expr.index, frame));
                if (index < 0 || index >= entry.length)
                    throw Error('Array index ' + index + ' is out of bounds.');
                accesses.push({ id: entry.id, index });
                return [entry.cells, String(index)];
            }
            if (expr.kind === 'member') {
                const { fields } = object(evaluate(expr.object, frame));
                if (!fields.has(expr.name))
                    throw Error('Unknown field ' + expr.name + '.');
                return [fields, expr.name];
            }
            throw Error('Expected a variable or field.');
        }
        function calculate(op, a, b) {
            if (op === '==' || op === '!=')
                return op === '==' ? a === b : a !== b;
            if (op === '+' && (typeof a === 'string' || typeof b === 'string')) {
                const text = String(a) + String(b);
                if (text.length > 4000)
                    throw Error('String size limit reached.');
                return text;
            }
            const x = integer(a), y = integer(b);
            switch (op) {
                case '+': return (x + y) | 0;
                case '-': return (x - y) | 0;
                case '*': return Math.imul(x, y);
                case '/':
                case '%':
                    if (!y)
                        throw Error('Division by zero.');
                    return (op === '/' ? x / y : x % y) | 0;
                case '<': return x < y;
                case '>': return x > y;
                case '<=': return x <= y;
                case '>=': return x >= y;
                default: throw Error('Unsupported operator ' + op + '.');
            }
        }
        function evaluate(expr, frame) {
            switch (expr.kind) {
                case 'literal': return expr.value;
                case 'name':
                    if (expr.name === 'this')
                        return frame.self;
                // Fall through for variable lookup.
                case 'member': {
                    if (expr.kind === 'member' && isIntegerConstant(expr))
                        return integerConstants[expr.name];
                    if (expr.kind === 'member' && expr.name === 'length') {
                        const receiver = evaluate(expr.object, frame);
                        if (receiver && typeof receiver === 'object' && arrays.has(receiver.ref))
                            return array(receiver).length;
                        const fields = object(receiver).fields;
                        if (fields.has('length'))
                            return fields.get('length');
                        throw Error('Unknown field length.');
                    }
                    const [values, name] = slot(expr, frame);
                    return values.get(name);
                }
                case 'unary': {
                    if (expr.op.includes('++') || expr.op.includes('--')) {
                        const [values, name] = slot(expr.expr, frame);
                        const old = integer(values.get(name));
                        const next = (old + (expr.op.includes('++') ? 1 : -1)) | 0;
                        values.set(name, next);
                        recordChange(expr, frame, old, next);
                        return expr.op.startsWith('post') ? old : next;
                    }
                    const value = evaluate(expr.expr, frame);
                    return expr.op === '!' ? !bool(value) : (expr.op === '-' ? -integer(value) : integer(value)) | 0;
                }
                case 'binary': {
                    if (['=', '+=', '-=', '*=', '/=', '%='].includes(expr.op)) {
                        const [values, name] = slot(expr.left, frame);
                        const old = values.get(name);
                        const right = evaluate(expr.right, frame);
                        const value = expr.op === '=' ? right : calculate(expr.op[0], old, right);
                        if (expr.op === '+=' && (typeof old === 'string' || typeof right === 'string'))
                            recordString(expr, 'String concatenation', [old, right], value, 'Appends the right value to the String.');
                        values.set(name, value);
                        recordChange(expr, frame, old, value);
                        return value;
                    }
                    const left = evaluate(expr.left, frame);
                    if (expr.op === '&&')
                        return bool(left) && bool(evaluate(expr.right, frame));
                    if (expr.op === '||')
                        return bool(left) || bool(evaluate(expr.right, frame));
                    const right = evaluate(expr.right, frame);
                    const result = calculate(expr.op, left, right);
                    if (expr.op === '+' && (typeof left === 'string' || typeof right === 'string'))
                        recordString(expr, 'String concatenation', [left, right], result, 'Joins the two values into a String.');
                    return result;
                }
                case 'index': {
                    const [values, name] = slot(expr, frame);
                    return values.get(name);
                }
                case 'array': {
                    const size = expr.items ? expr.items.length : integer(evaluate(expr.size, frame));
                    if (size < 0 || size > MAX_ARRAY_LENGTH) {
                        const current = source.split('\n')[line - 1] ?? '';
                        const bracket = current.indexOf('[');
                        diagnostic('Array Limit Error', 'Array length exceeds limit', 'Requested array length: ' + size.toLocaleString('en-US') +
                            '. Maximum supported array length: ' + MAX_ARRAY_LENGTH.toLocaleString('en-US') + '.', line, bracket < 0 ? 1 : bracket + 2, String(size).length, 'Use a smaller array for this browser-based visualization.');
                    }
                    if (heap.size + arrays.size >= 60)
                        throw Error('Object limit reached.');
                    const value = { ref: nextId() };
                    const cells = new Map();
                    arrays.set(value.ref, { type: expr.type, cells, length: size });
                    for (let i = 0; i < size; i++)
                        cells.set(String(i), initial(expr.type));
                    expr.items?.forEach((item, i) => cells.set(String(i), evaluate(item, frame)));
                    return value;
                }
                case 'new': {
                    const args = expr.args.map(arg => evaluate(arg, frame));
                    const owner = classes.get(expr.name);
                    if (!owner)
                        throw Error('Unknown class ' + expr.name + '.');
                    if (heap.size + arrays.size >= 60)
                        throw Error('Object limit reached.');
                    const value = { ref: nextId() };
                    const fields = new Map();
                    heap.set(value.ref, { owner, fields });
                    const fieldFrame = { id: 0, label: owner.name, owner, self: value, params: [], scopes: [] };
                    owner.fields.forEach(({ type }, name) => fields.set(name, initial(type)));
                    owner.fields.forEach(({ expr }, name) => { if (expr)
                        fields.set(name, evaluate(expr, fieldFrame)); });
                    if (args.length || owner.methods.some(method => method.name === '<init>'))
                        invoke(owner, '<init>', value, args);
                    return value;
                }
                case 'call': {
                    const target = expr.target;
                    if (target.kind === 'member' && ['print', 'println'].includes(target.name) &&
                        target.object.kind === 'member' && target.object.name === 'out' &&
                        target.object.object.kind === 'name' && target.object.object.name === 'System') {
                        if (expr.args.length > 1)
                            throw Error('print and println accept at most one argument.');
                        const value = expr.args.length ? evaluate(expr.args[0], frame) : '';
                        output += (typeof value === 'string' ? value : show(value)) + (target.name === 'println' ? '\n' : '');
                        if (output.length > 8000)
                            throw Error('Console output limit reached.');
                        return null;
                    }
                    if (target.kind === 'name')
                        return invoke(frame.owner, target.name, frame.self, expr.args.map(arg => evaluate(arg, frame)));
                    if (target.kind !== 'member')
                        throw Error('Unsupported method call.');
                    const owner = target.object.kind === 'name' ? classes.get(target.object.name) : undefined;
                    const receiver = owner ? null : evaluate(target.object, frame);
                    if (!owner && typeof receiver === 'string' && Object.prototype.hasOwnProperty.call(stringMethods, target.name)) {
                        const args = expr.args.map(arg => evaluate(arg, frame));
                        const first = args[0], second = args[1];
                        let result;
                        let message;
                        switch (target.name) {
                            case 'length':
                                result = receiver.length;
                                message = 'Returns the number of UTF-16 code units in the String.';
                                break;
                            case 'charAt': {
                                const index = integer(first);
                                if (index < 0 || index >= receiver.length)
                                    stringIndexError(expr, 'String index ' + index + ' is out of bounds.');
                                result = receiver.charAt(index);
                                message = 'Returns the character at index ' + index + '.';
                                break;
                            }
                            case 'substring': {
                                const start = integer(first), end = integer(second);
                                if (start < 0 || end < start || end > receiver.length)
                                    stringIndexError(expr, 'String substring indexes are out of bounds.');
                                result = receiver.slice(start, end);
                                message = 'Returns the substring from index ' + start + ' up to, but excluding, ' + end + '.';
                                break;
                            }
                            case 'indexOf':
                                if (typeof first !== 'string')
                                    throw Error('String argument is null.');
                                result = receiver.indexOf(first);
                                message = 'Returns the first matching index, or -1 if there is no match.';
                                break;
                            default:
                                result = typeof first === 'string' && receiver === first;
                                message = 'Checks whether the Strings contain the same characters.';
                        }
                        recordString(expr, 'String.' + target.name, [receiver, ...args], result, message);
                        return result;
                    }
                    if (!owner && receiver === null)
                        throw Error('Cannot call a method on null.');
                    return invoke(owner ?? object(receiver).owner, target.name, receiver, expr.args.map(arg => evaluate(arg, frame)));
                }
            }
        }
        function run(statement, frame) {
            const { kind, line } = statement;
            if (kind === 'block' || kind === 'for') {
                frame.scopes.push(new Map());
                try {
                    if (kind === 'block') {
                        for (const child of statement.body) {
                            const result = run(child, frame);
                            if (result)
                                return result;
                        }
                    }
                    else {
                        run(statement.init, frame);
                        return runLoop(statement.condition, line, statement.body, frame, 'for', statement.update);
                    }
                }
                finally {
                    frame.scopes.pop();
                }
                return;
            }
            if (kind === 'if') {
                if (checkCondition(statement.condition, line, frame, 'if', !!statement.otherwise))
                    return run(statement.body, frame);
                if (statement.otherwise)
                    return run(statement.otherwise, frame);
                return;
            }
            if (kind === 'while')
                return runLoop(statement.condition, line, statement.body, frame, 'while');
            if (kind === 'break') {
                snapshot(line, true);
                executedLine = line;
                explanation = { line, operation: 'Break', expression: 'break', explanation: 'Leaves the nearest loop or switch.' };
                snapshot(line);
                throw breakSignal;
            }
            if (kind === 'switch')
                return runSwitch(statement, frame);
            snapshot(line, true);
            if (kind === 'declare') {
                const value = statement.expr ? evaluate(statement.expr, frame) : initial(statement.type);
                frame.scopes[frame.scopes.length - 1].set(statement.name, value);
                executedLine = line;
                explanation = { line, operation: 'Variable declaration',
                    expression: statement.type + ' ' + statement.name + (statement.expr ? ' = ' + expressionText(statement.expr) : ''),
                    updated: show(value), explanation: 'Creates ' + statement.name + ' and stores its initial value.' };
            }
            else if (kind === 'return') {
                const value = statement.expr ? evaluate(statement.expr, frame) : null;
                executedLine = line;
                explanation = { line, operation: 'Return', expression: 'return' + (statement.expr ? ' ' + expressionText(statement.expr) : ''),
                    updated: show(value), explanation: 'Returns control and the result to the calling method.' };
                snapshot(line);
                return { value };
            }
            else if (kind === 'expr' && statement.expr) {
                const expr = statement.expr;
                const target = expr.kind === 'unary' ? expr.expr : expr.kind === 'binary' ? expr.left : undefined;
                const previous = peek(target, frame);
                evaluate(expr, frame);
                executedLine = line;
                explanation = describe(expr, frame, line, previous);
            }
            snapshot(line);
        }
        function runLoop(condition, at, body, frame, context, update) {
            const names = [];
            function collect(expr) {
                if (expr.kind === 'name' || expr.kind === 'member') {
                    const name = expressionText(expr);
                    if (peek(expr, frame) !== undefined && !names.includes(name))
                        names.push(name);
                }
                else if (expr.kind === 'binary') {
                    collect(expr.left);
                    collect(expr.right);
                }
                else if (expr.kind === 'unary')
                    collect(expr.expr);
            }
            collect(condition);
            const expressions = new Map();
            function collectTargets(expr) {
                if (expr.kind === 'name' || expr.kind === 'member')
                    expressions.set(expressionText(expr), expr);
                else if (expr.kind === 'binary') {
                    collectTargets(expr.left);
                    collectTargets(expr.right);
                }
                else if (expr.kind === 'unary')
                    collectTargets(expr.expr);
            }
            collectTargets(condition);
            const loop = { id: loops.length + 1, line: at, condition: expressionText(condition), names, rows: [] };
            loops.push(loop);
            for (let iteration = 1;; iteration++) {
                const row = {
                    iteration, values: names.map(name => [name, peek(expressions.get(name), frame) ?? '—']),
                    condition: false, output: '', changes: [], startStep: steps.length, endStep: steps.length
                };
                const outputStart = output.length;
                const active = { frameId: frame.id, row, updating: false };
                let checked = false;
                activeIterations.push(active);
                try {
                    row.condition = checkCondition(condition, at, frame, context);
                    row.conditionStep = steps.length - 1;
                    checked = true;
                    if (!row.condition)
                        return;
                    let result;
                    try {
                        result = run(body, frame);
                    }
                    catch (signal) {
                        if (signal === breakSignal)
                            return;
                        throw signal;
                    }
                    if (result)
                        return result;
                    if (update) {
                        snapshot(at, true);
                        const target = update.kind === 'unary' ? update.expr : update.kind === 'binary' ? update.left : undefined;
                        const previous = peek(target, frame);
                        active.updating = true;
                        try {
                            evaluate(update, frame);
                        }
                        finally {
                            active.updating = false;
                        }
                        executedLine = at;
                        explanation = describe(update, frame, at, previous);
                        snapshot(at);
                    }
                }
                finally {
                    activeIterations.pop();
                    row.output = output.slice(outputStart);
                    row.endStep = Math.max(row.startStep, steps.length - 1);
                    if (checked)
                        loop.rows.push(row);
                }
            }
        }
        // Evaluate each operand once, respecting Java's short-circuit rules.
        function evaluatePart(expr, frame) {
            const label = expressionText(expr);
            if (expr.kind === 'binary' && ['&&', '||', '==', '!=', '<', '>', '<=', '>='].includes(expr.op)) {
                const left = evaluatePart(expr.left, frame);
                const logical = expr.op === '&&' || expr.op === '||';
                const skip = logical && (expr.op === '&&' ? !bool(left.value) : bool(left.value));
                const right = skip ? null : evaluatePart(expr.right, frame);
                const value = logical
                    ? (skip ? bool(left.value) : bool(right.value))
                    : calculate(expr.op, left.value, right.value);
                const children = [];
                if (left.node.operator)
                    children.push(left.node);
                if (right?.node.operator)
                    children.push(right.node);
                if (skip)
                    children.push({ expression: expressionText(expr.right), result: 'Skipped (short-circuit)' });
                return { value, node: { expression: label, left: show(left.value), operator: expr.op,
                        right: right ? show(right.value) : 'Skipped', result: String(value).toUpperCase(), children } };
            }
            if (expr.kind === 'unary' && expr.op === '!') {
                const child = evaluatePart(expr.expr, frame);
                const value = !bool(child.value);
                return { value, node: { expression: label, left: show(child.value), operator: '!', right: '—',
                        result: String(value).toUpperCase(), children: child.node.operator ? [child.node] : [] } };
            }
            const value = evaluate(expr, frame);
            return { value, node: { expression: label, result: typeof value === 'boolean' ? String(value).toUpperCase() : show(value) } };
        }
        function publishEvaluation(at, detail, message, operation) {
            executedLine = at;
            evaluation = detail;
            explanation = { line: at, operation, expression: detail.expression, explanation: message };
            evaluationExplanation = explanation;
            snapshot(at);
        }
        function checkCondition(condition, at, frame, context, hasElse = false) {
            snapshot(at, true);
            const result = evaluatePart(condition, frame);
            const value = bool(result.value);
            const action = context === 'if'
                ? (value ? 'Enter the if branch.' : hasElse ? 'Enter the else branch.' : 'Skip the if branch.')
                : (value ? 'Enter the loop body.' : 'Exit the loop.');
            publishEvaluation(at, { line: at, expression: expressionText(condition), root: result.node, action }, 'Checks the condition. It is ' + String(value) + '.', 'Condition check');
            return value;
        }
        function runSwitch(statement, frame) {
            snapshot(statement.line, true);
            const value = evaluate(statement.selector, frame);
            if (typeof value !== 'number' && typeof value !== 'string')
                throw Error('Switch requires an int or string value.');
            let selected = -1;
            let fallback = -1;
            const comparisons = [];
            for (let i = 0; i < statement.cases.length && selected < 0; i++) {
                const branch = statement.cases[i];
                if (!branch.labels) {
                    fallback = i;
                    continue;
                }
                for (const label of branch.labels) {
                    const candidate = evaluate(label, frame);
                    const matches = candidate === value;
                    comparisons.push({ expression: 'case ' + expressionText(label), left: show(value),
                        operator: '==', right: show(candidate), result: String(matches).toUpperCase() });
                    if (matches) {
                        selected = i;
                        break;
                    }
                }
            }
            if (selected < 0)
                selected = fallback;
            const branch = statement.cases[selected];
            const target = !branch ? 'No matching case' : branch.labels
                ? 'case ' + branch.labels.map(expressionText).join(', ') : 'default';
            const action = branch ? 'Enter ' + target + '.' : 'Continue after the switch.';
            publishEvaluation(statement.line, { line: statement.line, expression: 'switch (' + expressionText(statement.selector) + ')',
                root: { expression: expressionText(statement.selector), left: show(value), operator: 'matches', right: target,
                    result: branch ? 'Selected' : 'No match', children: comparisons }, action }, action, 'Switch selection');
            if (!branch)
                return;
            frame.scopes.push(new Map());
            try {
                for (let i = selected; i < statement.cases.length; i++) {
                    const current = statement.cases[i];
                    for (const child of current.body) {
                        const result = run(child, frame);
                        if (result)
                            return result;
                    }
                    if (current.arrow)
                        break;
                }
            }
            catch (signal) {
                if (signal !== breakSignal)
                    throw signal;
            }
            finally {
                frame.scopes.pop();
            }
        }
        function invoke(owner, name, self, args) {
            const candidates = owner.methods.filter(method => method.name === name && method.params.length === args.length && (self !== null || method.static));
            if (candidates.length !== 1)
                throw Error('Expected a unique compatible method ' + owner.name + '.' + name + '.');
            if (frames.length >= 30)
                throw Error('Call stack limit reached.');
            const method = candidates[0];
            const frame = { id: ++frameId, params: method.params, owner, self: method.static ? null : self, label: owner.name + '.' + (name === '<init>' ? owner.name : name), scopes: [new Map(method.params.map((param, i) => [param, args[i]]))] };
            const callerLine = line;
            const call = {
                id: frame.id, parentId: frames[frames.length - 1]?.id ?? null, label: frame.label,
                args: method.params.map((param, i) => [param, show(args[i]).slice(0, 180)]),
                startStep: steps.length,
                recursive: frames.some(active => active.label === frame.label)
            };
            calls.push(call);
            frames.push(frame);
            let result;
            try {
                executedLine = method.line;
                explanation = { line: method.line, operation: 'Method entry', expression: frame.label,
                    explanation: 'Enters ' + frame.label + ' and makes its arguments available.' };
                snapshot(method.line);
                result = run(method.body, frame)?.value ?? null;
            }
            finally {
                frames.pop();
            }
            // Completion is recorded only after a successful return, at the caller snapshot.
            const returnValue = method.returnsVoid ? 'void' : show(result).slice(0, 180);
            explanation = { line: callerLine, operation: 'Method completed', expression: frame.label,
                updated: returnValue, explanation: frame.label + ' finishes' + (method.returnsVoid ? '.' : ' and returns ' + returnValue + '.') };
            snapshot(frames.length ? callerLine : line, frames.length > 0);
            call.endStep = steps.length - 1;
            call.returnValue = returnValue;
            return result;
        }
        // The launcher supplies an empty argument array. Reserve ID 0 for it.
        arrays.set(0, { type: 'String', cells: new Map(), length: 0 });
        invoke(entry, 'main', null, [{ ref: 0 }]);
        snapshot(line);
        return { steps, loops, calls, complexity: analyzeComplexity(classes, entry) };
    }
    catch (error) {
        if (error instanceof TraceLimitReached) {
            const last = steps[steps.length - 1];
            const at = last.executedLine ?? last.line;
            return { steps, loops, calls, traceLimit: true, diagnostic: {
                    category: 'Execution Limit Error', title: 'Trace limit reached',
                    message: 'The program reached the maximum trace limit of 10,0000 steps. Execution was stopped to keep the visualizer responsive.',
                    line: at, column: 1, length: 1,
                    suggestion: 'Reduce the input size or simplify the loop.'
                } };
        }
        if (error instanceof JavaDiagnostic)
            return { steps: [], loops: [], calls: [], diagnostic: error.diagnostic };
        const message = error === breakSignal ? 'break must be inside a loop or switch.' : error instanceof Error ? error.message : String(error);
        const limited = /limit|exceeded|size limit/i.test(message);
        const category = limited ? 'Execution Limit Error' : 'Runtime Error';
        const sourceLine = source.split('\n')[line - 1] ?? '';
        const operator = /division by zero/i.test(message) ? sourceLine.search(/[/%]/) : -1;
        const column = operator >= 0 ? operator + 1 : Math.max(1, sourceLine.search(/\S/) + 1);
        return { steps: [], loops: [], calls: [], diagnostic: { category,
                title: limited ? 'Execution limit reached' : /division by zero/i.test(message) ? 'Division by zero' : 'Runtime failure',
                message: /division by zero/i.test(message) ? 'Cannot divide by zero.' : message,
                line, column, length: 1,
                suggestion: /division by zero/i.test(message) ? 'Check that the divisor is not zero before dividing.' : limited ? 'Reduce the input or check for a loop that never ends.' : undefined } };
    }
    finally {
        let upcoming = null;
        for (let i = steps.length - 1; i >= 0; i--) {
            upcoming = steps[i].nextLine ?? upcoming;
            steps[i].nextLine = upcoming;
        }
    }
}
self.addEventListener('message', (event) => {
    const result = traceJava(event.data, chunk => self.postMessage({ kind: 'chunk', steps: chunk }));
    const remainder = result.steps.length % TRACE_CHUNK_SIZE;
    if (remainder)
        self.postMessage({ kind: 'chunk', steps: result.steps.slice(-remainder) });
    self.postMessage({ ...result, kind: 'complete', steps: [] });
});
