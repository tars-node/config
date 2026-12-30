'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const TarsStream = require('@tars/stream');
const ConfigParser = require('@tars/utils').Config;
const TarsError = require('@tars/rpc/core/util/TarsError.js').TarsError;

// Fixed GBK bytes, independently checked with Python's standard-library gbk codec.
const gbkText = Buffer.from('6e616d653dd6d0cec40a', 'hex');
const gbkJson = Buffer.from('7b226e616d65223a22d6d0cec4222c22656e61626c6564223a66616c73657d', 'hex');
const gbkFilename = Buffer.from('d6d0cec42e636f6e66', 'hex');
const text = 'name=中文\n';
const cText = '<main>\n' + text + '</main>\n';
const jsonText = '{"name":"中文","enabled":false}';
const gbkConfig = Buffer.concat([Buffer.from('<main>\n'), gbkText, Buffer.from('</main>\n')]);
const files = {
    'gbk.txt': gbkText,
    'gbk.conf': gbkConfig,
    'gbk.json': gbkJson,
    'utf8.txt': Buffer.from(text, 'utf8'),
    'utf8.conf': Buffer.from(cText, 'utf8'),
    'utf8.json': Buffer.from(jsonText, 'utf8'),
    'utf8-bom.txt': Buffer.from('\ufeff' + text, 'utf8'),
    'Hello.conf': gbkConfig,
    '中文.conf': gbkText,
    'second.conf': gbkText
};

let tars;
function makeProxy(Proxy) {
    const proxy = new Proxy();
    proxy._worker = {
        // Only the RPC transport is replaced. Request/response streams and proxy
        // encoding/decoding remain real; no socket, timer or server is started.
        tars_invoke(method, request) {
            const input = new TarsStream.TarsInputStream(request);
            const output = new TarsStream.TarsOutputStream();
            output.writeInt32(0, 0);
            if (method === 'loadConfigByInfo') {
                const info = input.readStruct(1, true, tars.ConfigInfo);
                assert.strictEqual(Object.hasOwn(files, info.filename), true);
                output.writeString(2, files[info.filename], true);
            } else {
                assert.strictEqual(method, 'ListAllConfigByInfo');
                input.readStruct(1, true, tars.GetConfigListInfo);
                const names = TarsStream.List(TarsStream.String, true);
                names.value.push(gbkFilename, Buffer.from('second.conf'));
                output.writeList(2, names);
            }
            return Promise.resolve({
                request: { costtime: 0 },
                response: { sBuffer: output.getBinBuffer() }
            });
        }
    };
    return proxy;
}

// Replace only @tars/rpc's communicator at the module-loading boundary, then
// restore its cache entry. Both local business modules and @tars/stream are real.
const rpcPath = require.resolve('@tars/rpc');
const previousRpc = require.cache[rpcPath];
const rpcStub = new Module(rpcPath);
rpcStub.loaded = true;
rpcStub.exports = {
    error: TarsError,
    Communicator: { New() { return { stringToProxy: makeProxy }; } }
};
let Config;
try {
    require.cache[rpcPath] = rpcStub;
    Config = require('..');
    tars = require('../ConfigFProxy').tars;
} finally {
    if (previousRpc) {
        require.cache[rpcPath] = previousRpc;
    } else {
        delete require.cache[rpcPath];
    }
}

function setup(t) {
    const parser = new ConfigParser();
    parser.parseText('<tars>\n<application>\n<server>\napp=Demo\nserver=Hello\nlocalip=127.0.0.1\n</server>\n</application>\n</tars>\n');
    const previousListeners = new Set(process.listeners('message'));
    t.after(() => {
        for (const listener of process.listeners('message')) {
            if (!previousListeners.has(listener)) process.removeListener('message', listener);
        }
    });
    return new Config(parser);
}

test('decodes explicit GBK text through the real proxy and public loadConfig', { concurrency: false }, async (t) => {
    const content = await setup(t).loadConfig('gbk.txt', { format: 'TEXT', encoding: 'gbk' });
    assert.strictEqual(content, text);
    assert.strictEqual(typeof content, 'string');
    assert.strictEqual(content.includes('\ufffd'), false);
});

test('parses explicit GBK C configuration with the real ConfigParser', { concurrency: false }, async (t) => {
    assert.deepStrictEqual(await setup(t).loadConfig('gbk.conf', { encoding: 'gbk' }), { main: { name: '中文' } });
});

test('preserves default UTF-8 text, JSON, C objects and BOM bytes', { concurrency: false }, async (t) => {
    const config = setup(t);
    assert.strictEqual(await config.loadConfig('utf8.txt', { format: 'TEXT' }), text);
    assert.strictEqual(await config.loadConfig('utf8-bom.txt', { format: 'TEXT' }), '\ufeff' + text);
    assert.deepStrictEqual(await config.loadConfig('utf8.json', { format: 'JSON' }), { name: '中文', enabled: false });
    assert.deepStrictEqual(await config.loadConfig('utf8.conf'), { main: { name: '中文' } });
});

test('preserves explicit utf8 and utf-8 text including a leading BOM', { concurrency: false }, async (t) => {
    const config = setup(t);
    for (const encoding of ['utf8', 'utf-8']) {
        assert.strictEqual(await config.loadConfig('utf8.txt', { format: 'TEXT', encoding }), text);
        assert.strictEqual(await config.loadConfig('utf8-bom.txt', { format: 'TEXT', encoding }), '\ufeff' + text);
    }
});

test('decodes explicit GBK before JSON parsing', { concurrency: false }, async (t) => {
    assert.deepStrictEqual(await setup(t).loadConfig('gbk.json', { format: 'JSON', encoding: 'gbk' }), { name: '中文', enabled: false });
});

test('forwards encoding through multi-file loads without changing caller options', { concurrency: false }, async (t) => {
    const options = Object.freeze({ format: 'TEXT', encoding: 'gbk' });
    assert.deepStrictEqual(await setup(t).loadConfig(['gbk.txt', 'gbk.json'], options), [
        { filename: 'gbk.txt', content: text },
        { filename: 'gbk.json', content: jsonText }
    ]);
});

test('forwards encoding through loadServerConfig', { concurrency: false }, async (t) => {
    assert.deepStrictEqual(await setup(t).loadServerConfig({ encoding: 'gbk' }), { main: { name: '中文' } });
});

test('decodes GBK file names through loadList', { concurrency: false }, async (t) => {
    assert.deepStrictEqual(await setup(t).loadList({ encoding: 'gbk' }), ['中文.conf', 'second.conf']);
});

test('forwards encoding from the options-only loadConfig entry through list and content', { concurrency: false }, async (t) => {
    assert.deepStrictEqual(await setup(t).loadConfig({ format: 'TEXT', encoding: 'gbk' }), [
        { filename: '中文.conf', content: text },
        { filename: 'second.conf', content: text }
    ]);
});

test('keeps direct proxy defaults as strings and raw bytes opt-in per call', { concurrency: false }, async () => {
    const proxy = makeProxy(tars.ConfigProxy);
    const info = new tars.ConfigInfo();
    info.filename = 'utf8.txt';
    assert.strictEqual((await proxy.loadConfigByInfo(info)).response.arguments.config, text);
    info.filename = 'gbk.txt';
    const raw = (await proxy.loadConfigByInfo(info, { raw: true })).response.arguments.config;
    assert.strictEqual(Buffer.isBuffer(raw), true);
    assert.deepStrictEqual(raw, gbkText);
    const originalDefault = (await proxy.loadConfigByInfo(info)).response.arguments.config;
    assert.strictEqual(typeof originalDefault, 'string');
    assert.strictEqual(originalDefault, gbkText.toString('utf8'));
    const listInfo = new tars.GetConfigListInfo();
    const rawNames = (await proxy.ListAllConfigByInfo(listInfo, { raw: true })).response.arguments.vf.value;
    assert.deepStrictEqual(rawNames, [gbkFilename, Buffer.from('second.conf')]);
    const defaultNames = (await proxy.ListAllConfigByInfo(listInfo)).response.arguments.vf.value;
    assert.deepStrictEqual(defaultNames, [gbkFilename.toString('utf8'), 'second.conf']);
});
