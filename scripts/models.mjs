// The Whisper files this site hosts, from fixed commits, with the size and SHA-256 of each one.
// src/lib/models.ts repeats the commits. A unit test checks that the two agree.
const TOKENIZER = [2480466, '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'];
const PREPROCESSOR = [339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'];

export const models = [
  {
    repo: 'onnx-community/whisper-tiny',
    revision: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7',
    files: {
      'config.json': [2243, '46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d'],
      'generation_config.json': [3772, 'f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1'],
      'preprocessor_config.json': PREPROCESSOR,
      'tokenizer.json': TOKENIZER,
      'tokenizer_config.json': [282683, '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'],
      'onnx/encoder_model.onnx': [32904992, '6642befb640f950d4a8cbbd17834d59e7e75f575b81ccf213e06b050623ab1dd'],
      'onnx/encoder_model_quantized.onnx': [10124990, '2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19'],
      'onnx/decoder_model_merged_q4.onnx': [86713702, 'a7573efde84f7d018d59e50e7f860c03e26623d68e23eb6037b76135367e72eb'],
      'onnx/decoder_model_merged_quantized.onnx': [30719241, '25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3'],
    },
  },
  {
    repo: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    files: {
      'config.json': [2243, 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b'],
      'generation_config.json': [3832, '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0'],
      'preprocessor_config.json': PREPROCESSOR,
      'tokenizer.json': TOKENIZER,
      'tokenizer_config.json': [282682, '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573'],
      'onnx/encoder_model.onnx': [82468078, 'a9f3b752833b49e880dec91ee5b6d936112be7c3ea07c221024ba493439f46fe'],
      'onnx/encoder_model_quantized.onnx': [23201314, '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46'],
      'onnx/decoder_model_merged_q4.onnx': [123602419, '09f83b71ceedc97dab1d90b914715dc532a646a147abda11d83c64867b7c319c'],
      'onnx/decoder_model_merged_quantized.onnx': [53693315, 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b'],
    },
  },
];

/** The commit is in the folder name, so a new version never reuses a stored copy of the old one. */
export const modelDir = ({ repo, revision }) => `models/${repo.split('/')[1]}-${revision.slice(0, 12)}`;
