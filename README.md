# Squishead 擠頭殼

拍一張自拍 → 變成 Q 版 3D 大頭 → 大頭被關在手機裡 → 用力搖手機，看它撞牆、擠扁、Q 彈回來。

## 目前階段：網頁原型

只驗證一件事：「搖手機讓臉變形」好不好玩。好玩再考慮原生 iOS App。

- 3D 與玻璃盒子：three.js
- 臉部特徵點：MediaPipe Face Landmarker（瀏覽器內執行）
- 搖晃輸入：DeviceMotion 加速度計
- 軟體物理：Shape Matching（Müller 2005）

## 隱私

照片只在手機端處理，不上傳任何伺服器。
