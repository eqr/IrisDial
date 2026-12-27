import * as hmUI from '@zos/ui'
import { px } from '@zos/utils'
import { push } from '@zos/router'

AppWidget({
  build() {
    const h = px(120)
    hmUI.setAppWidgetSize({ h })
    const { w, radius } = hmUI.getAppWidgetSize()
    hmUI.createWidget(hmUI.widget.BUTTON, {
      x: 0, y: 0, w, h, radius: Math.min(radius || px(40), h / 2),
      normal_color: 0x7cc4ff, press_color: 0x5aa6e6, color: 0x04121f, text_size: px(34),
      text: 'Ask Iris',
      click_func: () => push({ url: 'page/index.page', params: 'ask:' + Date.now() }),
    })
  },
})
