import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { parseChromosomeFile } from './chromosome.js';
import { readHdf5CNDB } from './cndbHdf5.js';

// Tiny, zlib-compressed HDF5 files made independently with h5py. Each has
// the same first row and integer genomic intervals above 2^31. The 2.1 file
// has a dense spatial_position group with t_9007199254740993 inserted before
// t_9007199254740992. The packed files use big-endian float64 coordinates:
// 3.0 has gzip + shuffle with a partial last chunk; 4.0 has 300 rows.
const fixtures = {
  '2.1':
    'eNrtW01sG0UUfrNe22snEIfExAlucKNS3NAktuM2GFEaUjsYpcIhSZGgBdd1nWIpjU1shVoFKSAkwqH8CK5IRKggIqECQhyQqHqC9JCI' +
    'W09IPcIBkEBwQ2Z35s3Eu6mTHFrilvku376ZtzM7873Z2X1rv5WMj97l7nKDAU0DFTxQiyqib9Bs8/qTsDlSyfiE0nxd6aGWjViatcKt' +
    'AHXx+vUr0f2Vup7Nw4YfASe0gwbThbmzmTJAJyF0AB5aR8cEII6BNjqGhkEeOtqxVlbyDHo5dtN6lQ/i7rlccSafzYTT2RfnIuEldAe7' +
    'GOal+VcOPXEkdZQ27YENfRrIzp4+ZbCCtg050h82TdmVFpCQkJCQkJCQkJCQkJCQkGhQpI4kx5qTxns/gZaarER6PjdXyhdmt85OGBkB' +
    'np0wsgRPTiy/TGh7AD70acX0wlVMQvzSxnhqIpEwWrLmSfjVzXuhpkeJ/xuSicfHDf4C7XHkV0O3tl8CdhbfIuvGIpkQVsBzaHaxBjws' +
    'M6eZ14hdZ8NWFIWwUtaOjbzkNbfA8W5jCkEUmzr5VCpOQIVhLFvt3/wcnpO9fO/mfkHkbt/mfvwmkGm/vYN6Y3AFcY7NwaVYgky5QbCx' +
    'ORneItjWOszLh2OhMebjhR+/ouNDtiGryHZkB7ITWUN2IbuRMXvPs/I8i+/G7j58kPEAxt0xHn/Lt1cYfRP7vXu7oWTbcL/i7KOntgYO' +
    'i1CKNkG0aoMtQqqzi3mcs1zVuZ2fGO1Zth6SyIvIK8jac1iPvIi8gqwdx3rkReQVZO0E1iMvnhjeOR2W7mtYHeDKYcZ/IBPcOVyMFzzI' +
    '7cg+ZD/j4QByD/Ie5L3IQeRe5P07qMO+XXI9NMJ6+LJb6tAIOnwQaNz7kpT4pkic6mlEiUcnJxNwHp/pSAXgTeOyX/u497iUTkgX2SNX' +
    '5x0usXevlPgOl3h1f0PegCeS4+Ck+YqaX+XxzG4FbX6HFlkNxdyKe5u9qTVnsvkO6Nwnfpx26XnvtZGpZFyfRt2vSS85HVwN8j54L20D' +
    '31+kXg7Dq4V59Vq9Bqvd1dFJ3Qsqph7Xef2qxnUVAqLGj1slvjQLnvn58tjI1NFRsD+d/asJfLr3A/DtJ+93wJ9gHJ751HUQPqOHF66t' +
    'PQpv0MO3qxdn4BF6+Jin4zys0UPb17PvwCnaguMh5TtI09L83/6r4KWHxeuF3+AQdWj73DrfEjsFqr9DmEwrEVBMZiEWE5XfOjAexE8+' +
    'WaSIlDKLC9E0CyknN1mwiS8rLDBc3GSB9M/U/K9SIblv3dx961i/fEffvg5uywZptcXnANju54CfBtiZH1kGv9BACyIA73WZd3VXZ+24' +
    'A9Dpr43HACztEk8E1N53f23cBqB5N7MdaP+Ae7IT7WV8J9LQvoAP0C60E33mKyxXirmSzmdys4Wz+Wy6WCjly/SLOUOpmCnnMzMbytPG' +
    'T+rThenpUq5cqnl2OHmrnseS8RHx0cNA1vt6Zf1vAveU07FQaCgci0UORIeioVhskM80UUldp4iQR1XqOkW5RkS11XU6wIUjqlrX6SBX' +
    'k6j2uk5DXGKiOuo6Pcx1J6qzrlOMBwNRtRs7hUOhEI8QorrqOoWtYfOf419ia+fX',
  '3.0':
    'eNrtmM9PE0EUx9/M7C5LKVB+WkmVIpp4UGMCJnqyCSA1EDGoHCk/uoWN0DbdKnBrOKgkRg0nbv66qAf8QSJ/gNFw8ODFO4kxNtGTBxNO' +
    '2NmZWbpbChhN5DCfBB4zb+a9mTczm/BdiHZfqPa1+ICi66BAAIrZ5Hxrd7eFfwR2ZiDaPYj96/iI3SKKJ6wXHwZE/QF7Fc2NbPQVEU3b' +
    'CuyP0N8IKqARdEikMtOjWYCDCNkbCNg+e08Azt8ANH8fbyAnT18d6xkSaYK2XywW1Oxc2rAe81FQU7rNuZfPF3u7BvrZ4qEkJ2U8GR+j' +
    'FvM24bbj1GlXW/izMXeOZ7UgkUgkEolEIpFIJBKJ5D8z0BXt80fp//0IaotUidhNI2OZqeTu6gRVAIQ6QVWAi4MvZhCozO+oFkFmEetQ' +
    '+VzViRFgyobuzqEWLG1jjBHrZXEIel3vjiB4sD/LjDBRSotynPvcRcGe4uBtisTKE9mlSB8a2MzLntXk9kdNhj+9sffHLeFW4VblVuO2' +
    'glud20pufdzSq8yksbkmlqFfpCqS4DRbE0SKuL6BCSOZmjbHY+mUZWYLN/4tv1lrG9evocLMne4x/usjes+X6hYw/XyeUArTGSNhzu7+' +
    'FnHRW2TKXPSffy1Yib82s55L25U4xEosqlKZyIxOGzEzbplcG51cXR4RCmO9uA4ltT7LLEHbPgtS5rkQxwbtUHVt552z6KyCzk0C7jMh' +
    '7EyqCvmQ/RxFXN3+KlqTNxKJKYPHoOti/XEjMTWaNRylVIcwy4uVjgPgHAvhP/pWfcJ7rnVTyA5PcFntWTvMai12XTWeSmXiZrKwMusz' +
    'v1tjkf62q4M9PagQzDu/dY8nb3EpPeTpJ2XGL/LxLQCuG1qOZT6+1TO+XPy1ds/HpOT0oeh9SCQSiUQikUgkkj9hdnhldSaXIw+D59Tu' +
    'o/HGYO4R0kMR/xMEd6u1ldlhKw1I07RjTWeqTx4KkxNQ31YJ8OMn+U59uflo+A6en6y5f69h5GPEB/BrSH8lZt3K5/NLS8Hwu6dflNu9' +
    'FWQBYGJDa/4N+Gjbww==',
  '4.0':
    'eNrt2X9IlHcAx/HvPXen13XZ1SxcSHNWTkQkwjWJqKPE3UpKnItSUTN1XSt159EqIqJFuJCIiIho0SKiwrUWIRERES0kIiQiIiIkIiIi' +
    'IiJaRM275/3cPPshg7H1x+f9Ry/vvt49d9+e53zu+/wULi0b5Z/gN/F8PuMxQTO41zTp19TbzniDeX8Lw6WVVqDfyk3ccnuGPO3Q/JZx' +
    'xceDiVcxPtP+7a+dZ0v7+4kDofi/LpNuMo3PtLRFVy2NGfOxy5V4A8HEWOI9GZP82Zj49udzw5Xczvwx9j2LnM1kJcadF2u8sbXtzR2/' +
    '8Fsm4823ufa3Izu+nLuw3H7x5o1txlvW2tQY1+K2G4uLpqbcdsZj9anbODzaKKWUUkoppZRS6n9u4dzw/EA4/r3fZUYPWpWoX90c7Yi0' +
    'tQ6/OhFfAXBWJ+KrAF9VHv3BZbz2eHLVIsvWZd/h5bHe5HME7ZUNX+o2vAPGb1uW5bLvtZ/H7fp9bOozOG3/MKfZZbk9b05KPmOpk2IN' +
    'mRzrLZNkT09omEm6+JH9yIohr2bjhzEndX0nEu8P3ehBL6ZhOvpwBPoxvivbS2Nrx9lbKHc2NWgJLm1SYtseZ/cNftvc2rYqsqy+va0j' +
    'EhvY43vYs3r//O4b18Aj37cfF3K/4z//L/qDl9owYvDUBHics1LYHm1uiawZ/li0Bh2L9spc+F//tLCn+PMc+54Fb5vibHuKnR13REt0' +
    '6arm+khTR4S10aq+76c4K4xMt+EJTRHOxHm4GFswhpuGHPn7sBtPYy9ex7v4JLk/2mRgNhZgCZZhFTZiO27ALtyDh7EHL+BV7MdH+BL9' +
    'TGMW5mExzsEKrMOVuA47cRcexBN4Dq/gLXyAzzGNJd9MzMWpOAvLsRqX42rcjDtwPx7DM3gJb+A9fIoWO1IQJ2IhzsAwLsImjOJG3IZ7' +
    '8Siewot4De/gY3yFAT6/J2A+TsdSrMQGbMX1uBV34yE8ieexD2/jQ3yBPo7Q8TgZp2EIF2AtrsA1uAV34gE8jmfxMt7E+/gMPekc/5iD' +
    'RTgT5+FibMEYbsLtuA+78TT24nW8i0+Qj1KTgdlYgCVYhlXYiO24AbtwDx7GHryAV7EfH+FL9POXIQvzsBjnYAXW4Upch524Cw/iCTyH' +
    'V/AWPsDnmObn+MdcnIqzsByrcTmuxs24A/fjMTyDl/AG3sOnaI3k+MeJWIgzMIyLsAmjuBG34V48iqfwIl7DO/gYX2EgwPGP+TgdS7ES' +
    'G7AV1+NW3I2H8CSexz68jQ/xBfpGcfzjZJyGIVyAtbgC1+AW3IkH8Diexct4E+/jM/RwRXIs5mARzsR5uBhbMIabcDvuw248jb14He/i' +
    'E+fKKFcqMzAbC7AEy7AKG7EdN2AX7kHnSmgPXsCr2I+P8CX6uTKbhXlYjHOwAuuSV3KHft0osXWnnrt6zeDzxXff7x44Z40Pjfl0dvLc' +
    'tnikKX7tNsOc4/7Iqd3+rtSzyeX/+TfdcdmJC9tu653X8tMm2ueuzrseuaytLdoUaV0aa+6Y8ol932c/V3wx+5z982xOH0PMWohPyVDQ' +
    '/pIVysQszMYc+ww/lIuTMQ/zsQALcQlzvySMnWif34aqGa9mvJrxasZrGK9hvIbxGsZrGa9lvLZTiyRKKaWUUkoppZRSSimllFJKKaWU' +
    'UkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRSSimllFJKKaWUUkoppZRS6oPvL3wUUqk='
};

for (const [version, encoded] of Object.entries(fixtures)) {
  test('local CNDB ' + version + ' loads the first frame, bead types and exact genomic intervals', async () => {
    const bytes = inflateSync(Buffer.from(encoded, 'base64'));
    const file = new File([bytes], 'run.cndb');
    const {chains: [first]} = await readHdf5CNDB(file);
    assert.deepEqual(first.xyz, Array.from({length: 15}, (_, i) => i + .125));
    assert.deepEqual(first.intervals, Array.from({length: 10}, (_, i) => i + 3000000001));
    const {chains} = await parseChromosomeFile(file);
    assert.equal(chains.length, 1);
    assert.equal(chains[0].id, version === '2.1' ? 'chr21' : 'Chromosome');
    assert.deepEqual(chains[0].residues.map(r => r.compartment), ['A1', 'A2', 'B1', 'B2', 'B3']);
    assert.equal(chains[0].residues[4].endBp, 3000000010);
  });
}

test('a 4.0 Fast Start prefix shifts HDF5 addresses without a whole trajectory read', async () => {
  const prefix = new Uint8Array(16384);
  prefix.set(new TextEncoder().encode('CNDB4S\r\n'));
  const data = inflateSync(Buffer.from(fixtures['4.0'], 'base64'));
  const blob = new Blob([prefix, data]);
  let total = 0;
  const file = {
    name: 'fast.cndb', size: blob.size,
    slice(start, end) {
      total += end - start;
      return blob.slice(start, end);
    }
  };
  const {chains} = await parseChromosomeFile(file);
  assert.equal(chains[0].length, 5);
  assert.ok(total < data.length);
});

test('an invalid HDF5 user block cannot be treated as coordinates', async () => {
  const file = new File(['CNDB41\r\n'], 'broken.cndb');
  await assert.rejects(parseChromosomeFile(file));
});

test('dense HDF5 provenance keeps bead indices out of genomic labels', async () => {
  // h5py track_order=True, 18 attributes, gzip+shuffle and index-only intervals.
  const encoded =
    'eNrtWk1sG0UUfrO73q5/gp2QuklkhZDQJhII6jS0QZWqKtiuS9OkSnKohBpna6+JUeytbMcNSECqqiggQSuEegAJkPipemkvVRFFSDn0' +
    '0kNACAkOVBFCgJAqwo1LBWVmd8b2bGzWHBABzXfw88y87723b2ZnNM9+JRlLtPl6fECgaaBACOpxj2L/Y3ybjc/BX2MyGZuSAt9J/VZL' +
    'lh1mnfBJgMj49giOBOt3QPx+m/ENlb9TqUbIJ1KYI2+2qOeNVC5TOtJONXptDUQ1/GnTLGZyBb1slF7oojoDWAPrSFQn9IxRMPO5dOqU' +
    'WcqVc2bhzk460g2wrfljXn3Xe/PQk5Pjli+aQeaX2R6O8u0glScNPZPKFTLGUsosLDwHLEdeKmNGoWT0TcTGaJs9MtMbeTTKxbIcBAEB' +
    'AQEBAQEBAQEBAQEBgX8ICDz2nR+xtl1kQAhx9QBUvb+HrO8hDUCzeg5anx7cIv2SJFmqGrUjo0VatdAcni9syXwkpqfjMNBJH7oH4Cer' +
    'YoGel+Flq4axfuJMPJE8PFat8VjY/zCVg7Z0log+unTV2GpPOpU8Zk2KVF89YwHP++02S0VVR+NlR4velFoJiK6lISyXO1jPvfV3To/N' +
    'JGPYrgRAimGZocVO5oN52bt+47yl5SVabbZW2Kn11RsT5xPTWAvepOUmVr2SNkV1DJZwJCymp6kJVj9j8uwjvxwYmxlP4OhmSfu4TZj5' +
    'YcUDnxOjowAkYYk7z26H60QjaTsbPPx1DA7ItgaJd9/K3TjMUgoplm0MnRuHsGJ3kCQ/9WD/UdhAdgep3r19KKhDhdq4D4v2tYgOL1IN' +
    'DxZr1zZehYvUKKmKfh/uugBhGgfBZwPqh7CLapCpu328/zKo1GiAJPLW+1fgD0oh/Stf3v4EEtQLie/Mx4kbcIVSSLnuocq3N+E61VCx' +
    'eOvcyM8wQZ+FzOGt3uBvRqxy4v+wU1rz7+Wyyi0Gbt65THJZ5CaOyx436dxkcQuGm2hu9XHzya06bvlwc8gtPW7uJi91fCrOx/qTkknV' +
    'cWKO2lLmT0xnxbtZv4xPSjLW3vcAHeuDHRrseImOV09W2T5Z/dgf+YIktqeRcQSl+cVsdsGo2ke0P2NkF/RyrV/D9i2/kvJady00hYak' +
    '1J64r6W8zEzF48SP88jrbTGvazsb59mZJ0UsQQEBAQEBAQEBAYH/PJZm03OrqKcr0hOOLK32vTe3OvcrqK8fxBfrL9QPNtcnh2xpX4aq' +
    'twLJcUuQqreHv1uvvLsL6vRqWN6St1GpyS3JQ6VKJfsbWCIZqytdEu3Byz+qCHwQwDkomYvFtJGKDtNxZ9aY10A1Cp63x4XXJpa7gMC/' +
    'CP79Jzh7cf40Aj904jc2PV8082bJzNMfK7oRsgqDoeo7rG3afY6g2o6EIGLZcf4hNXWqaFaMgl5IGy3ZDdbZlaz+gGW3kDmZyuhlvWSU' +
    'W7LjrbMjW/1By07WLOb1cqpiFEs4Onc7cp0dxer31u97u8Fl36vt2hwv6sZDjXnDbjypMW+PG09uzBtx4ymNeY+78TyNeXvdeGpj3j43' +
    '3rbGvFE3ntaY94Qbz9vknNztwvM14UVdeH7X9/9PfxNKEQ==';
  const prefix = new Uint8Array(16384);
  prefix.set(new TextEncoder().encode('CNDB41\r\n'));
  const file = new File([prefix, inflateSync(Buffer.from(encoded, 'base64'))], 'dense.cndb');
  const {title, chains: [chain]} = await parseChromosomeFile(file);
  assert.equal(title, 'Dense NDB');
  assert.equal(chain.id, 'chr21');
  assert.equal(chain.length, 4);
  assert.ok(chain.residues.every(r => r.startBp == null && r.endBp == null));
});
