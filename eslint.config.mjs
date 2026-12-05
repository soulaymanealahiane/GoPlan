export default [
 {ignores:['dist/server/**','dist/.openai/**','.sites-runtime/**','node_modules/**']},
 {files:['**/*.{js,mjs}'],rules:{'no-dupe-args':'error','no-unreachable':'error','valid-typeof':'error'}}
];
