const {load}=require('./load.cjs'); const t=performance.now(); const {mod,native,manifest}=load();
console.log('load ms',Math.round(performance.now()-t),'exports',Object.keys(mod)); console.log('rev',mod.HARNESS_INTERFACE_REVISION,'caps',mod.CAPABILITIES,'natives required at load:',native);
const out=mod.activate({module:{generation:manifest.generation,label:'smoke',source:'installed',...manifest},backendTransport:{unary(){throw 1},stream(){throw 1}},privacyMode:1,telemetry:{tags:{},log:l=>console.log('LOG',l.message),increment(){},distribution(){},gauge(){}}});
console.log('activate ->',Object.keys(out),Object.keys(out.transport)); out.transport.dispose(); Promise.resolve(mod.deactivate()).then(()=>console.log('deactivated'));
