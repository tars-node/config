'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Config = require('..');
function setup(overrides = {}) {
    const values = { app: 'Demo', server: 'Hello', localip: '127.0.0.1', ...overrides };
    return new Config({ get(key, fallback) { return values[key.split('.').pop()] ?? fallback; } });
}

test('validates server and SET configuration', () => {
    assert.equal(setup().ConfigObj, 'tars.tarsconfig.ConfigObj');
    for (const field of ['app', 'server', 'localip']) assert.throws(() => setup({ [field]: '' }));
    assert.throws(() => setup({ enableset: 'y' }), /setdivision/);
});

test('forwards scope and returns typed or raw content in caller order', async () => {
    const config = setup({ enableset: 'Y', setdivision: 'Demo.zone.1' });
    const calls = [];
    config._client = { async loadConfigByInfo(info) {
        calls.push(info);
        if (info.filename === 'missing') throw new Error('not found');
        const config = info.filename === 'json' ? '{"enabled":false}' : '中文';
        return { response: { arguments: { config } } };
    } };
    assert.deepEqual(await config.loadConfig('json', { format: 'JSON', location: 'APP' }), {enabled: false});
    assert.equal(calls[0].appname, 'Demo');
    assert.equal(calls[0].servername, '');
    assert.equal(calls[0].setdivision, 'Demo.zone.1');
    const files = await config.loadConfig(['raw', 'json'], { format: 'TEXT' });
    assert.deepEqual(files.map(f => f.content), ['中文', '{"enabled":false}']);
    assert.equal(calls[1].servername, 'Hello');
    await assert.rejects(config.loadConfig('raw', {format: 'JSON'}), SyntaxError);
    await assert.rejects(config.loadConfig('missing'), /not found/);
});
