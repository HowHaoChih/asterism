# 相關專案與設計參考

本文件整理公開社群中與 Asterism 相同或相鄰領域的專案，作為功能設計與資料格式的參考對照。
清單只收錄公開、可查證的開源專案；每項都標明它解決的問題，方便讀者自行判斷重疊與差異。

## 收藏管理（管理自己的 stars）

- [astralapp/astral](https://github.com/astralapp/astral)：整理自己的 GitHub Stars 的桌面應用。
- [cfour-hi/gitstars](https://github.com/cfour-hi/gitstars)：瀏覽器內的 Starred Repositories Manager。
- 各類 stars manager／Chrome extension：以標籤、分類、搜尋整理自己的收藏。

## 追蹤動態（看別人 star 了什麼）

- [jnunemaker/stars](https://github.com/jnunemaker/stars)：收集所追蹤帳號的新 stars。
- [rowanu/constellations](https://github.com/rowanu/constellations)：GitHub Follows 與 Stars 視覺化，並推薦可 star 的專案。
- [raffomania/starfeed](https://github.com/raffomania/starfeed)：追蹤帳號的 star 動態 feed。
- [cheeaun/gh-starred-repos-feed](https://github.com/cheeaun/gh-starred-repos-feed)：單一帳號的 starred repos 轉 RSS。
- [kkdai/githubrss](https://github.com/kkdai/githubrss)：starred／follower 事件轉為 RSS 通知。

## 設計參考方向

以下幾個方向在既有專案裡分別被嘗試過，值得作為設計時的參考座標：

- 由使用者自行挑選的高訊號帳號清單作為觀察來源。
- 多人共同 star 同一個 repo 所形成的「共識訊號」。
- 依個人收藏歷史推導出的品味指紋。
- 收藏與公開 star 之間的落差推薦。

## 與既有專案的差異

Asterism 把上述幾個方向放在同一個本機優先（local-first）的應用裡：觀察名單、共識訊號與收藏都由使用者自己的資料決定，
不依賴任何外部策展名單，也不需要把收藏匯出到第三方帳號。上述開源專案多為單一功能或單一資料來源，
因此在功能邊界與資料自主權上與 Asterism 的重疊有限。

## 維護說明

本清單為人工整理，star 數與專案狀態會隨時間變動；引用前請以各專案目前的 README 與授權條款為準。
