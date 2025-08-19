// ===========================================
// 効率化版 GAS自動売買システム
// Discord通知 + SL/TP監視機能付き
// ===========================================

const CONFIG = {
  OANDA_API_BASE_URL: 'https://api-fxpractice.oanda.com', // デモ用口座のアドレスです。本番運用時は変更してください。
  MAX_RETRIES: 2,
  RETRY_DELAY: 1000,
  MAX_UNITS: 100000,
  MONITOR_INTERVAL: 5, // 5分間隔で監視
  // 通貨ペア変換マップ
  SYMBOLS: {
    'EURUSD': 'EUR_USD', 'USDJPY': 'USD_JPY', 'GBPUSD': 'GBP_USD', 'USDCHF': 'USD_CHF',
    'AUDUSD': 'AUD_USD', 'USDCAD': 'USD_CAD', 'NZDUSD': 'NZD_USD', 'EURJPY': 'EUR_JPY',
    'GBPJPY': 'GBP_JPY', 'AUDJPY': 'AUD_JPY', 'CHFJPY': 'CHF_JPY', 'CADJPY': 'CAD_JPY'
  }
};

// ===========================================
// 初期設定
// ===========================================

function setupEnvironment() {
  PropertiesService.getScriptProperties().setProperties({
   'OANDA_API_TOKEN': 'your api token',        // OANDAから取得したAPIトークン
    'OANDA_ACCOUNT_ID': 'your account id',      // OANDAアカウントID（数字）
    'WEBHOOK_SECRET': 'your own key (you can set this key as you want)',           // 任意の英数字（セキュリティ用）
    'DISCORD_WEBHOOK_URL': 'https://discord.com/api/webhooks/XXXXXXXXXXXXXX' // DiscordのWebhook URL
  });
  console.log('✅ 環境変数設定完了');
  discordNotify('🔧 システム設定', '環境変数が設定されました');
}

// ===========================================
// メイン処理
// ===========================================

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(5000)) return respond(429, 'System busy');
    
    console.log('📥 Webhook受信:', e?.postData?.contents);
    
    // リクエスト解析
    const data = parseRequest(e);
    if (!data) return respond(400, 'Invalid request');
    
    // 検証
    if (!validateRequest(data)) return respond(401, 'Validation failed');
    
    // 市場時間チェック（通貨ペア対応）
    if (!isMarketOpen(data.symbol)) {
      const symbolDisplay = displaySymbol(data.symbol);
      const isTryPair = data.symbol.includes('TRY');
      const timeInfo = isTryPair ? 'TRY関連通貨ペアの取引時間外' : '通常取引時間外';
      
      discordNotify('🌙 取引時間外', 
        `${data.action.toUpperCase()} ${symbolDisplay} ${data.units}単位\n${timeInfo}のためスキップしました`, 
        'info');
      return respond(400, 'Market closed');
    }
    
    // 取引実行
    discordNotify('⚡ 取引処理開始', `${data.action.toUpperCase()} ${displaySymbol(data.symbol)} ${data.units}単位`, 'processing');
    const result = executeTrade(data);
    
    // 結果通知
    if (result.success) {
      const price = result.data?.orderFillTransaction?.price || 'N/A';
      const orderId = result.data?.orderCreateTransaction?.id || 'N/A';
      discordNotify('✅ 取引成功', 
        `${data.action.toUpperCase()} ${displaySymbol(data.symbol)} ${Math.abs(data.units)}単位\n約定価格: ${price}\n注文ID: ${orderId}`, 
        'success', data);
    } else {
      discordNotify('❌ 取引失敗', 
        `${data.action.toUpperCase()} ${displaySymbol(data.symbol)}\nエラー: ${result.error}`, 
        'error', data);
    }
    
    return respond(result.success ? 200 : 500, result.success ? 'Success' : 'Trade failed', result);
    
  } catch (error) {
    console.error('doPost エラー:', error);
    discordNotify('🚨 システムエラー', `doPost関数でエラーが発生しました\n${error.message}`, 'error');
    return respond(500, 'Internal error');
  } finally {
    lock?.releaseLock();
  }
}

function parseRequest(e) {
  try {
    if (!e?.postData?.contents) return null;
    return JSON.parse(e.postData.contents);
  } catch (error) {
    console.error('JSON解析エラー:', error);
    return null;
  }
}

function validateRequest(data) {
  // 必須フィールドチェック
  if (!data?.action || !data?.symbol || !data?.units) return false;
  
  // Secretチェック（設定されている場合のみ）
  const secret = getProperty('WEBHOOK_SECRET');
  if (secret && data.secret !== secret) return false;
  
  // アクション検証
  if (!['buy', 'sell', 'close'].includes(data.action.toLowerCase())) return false;
  
  // 通貨ペア正規化
  data.symbol = normalizeSymbol(data.symbol);
  if (!data.symbol) return false;
  
  // 単位数制限
  if (Math.abs(data.units) > CONFIG.MAX_UNITS) return false;
  
  return true;
}

function normalizeSymbol(symbol) {
  if (!symbol) return null;
  
  const clean = symbol.toUpperCase().replace(/[^A-Z]/g, '');
  
  // 直接マッピング
  if (CONFIG.SYMBOLS[clean]) return CONFIG.SYMBOLS[clean];
  
  // 6文字形式を変換 (EURUSD → EUR_USD)
  if (clean.length === 6) {
    const converted = clean.substring(0, 3) + '_' + clean.substring(3, 6);
    return Object.values(CONFIG.SYMBOLS).includes(converted) ? converted : null;
  }
  
  return null;
}

// ===========================================
// 取引実行
// ===========================================

function executeTrade(data) {
  try {
    const action = data.action.toLowerCase();
    
    if (action === 'close') {
      return closePosition(data.symbol);
    } else {
      return createMarketOrder(data);
    }
  } catch (error) {
    return { success: false, error: error.message };
  }
}

function createMarketOrder(data) {
  const units = data.action.toLowerCase() === 'sell' ? -Math.abs(data.units) : Math.abs(data.units);
  
  const orderData = {
    order: {
      type: 'MARKET',
      instrument: data.symbol,
      units: units
    }
  };
  
  // SL/TP設定（価格精度を自動調整）
  if (data.stopLoss) {
    const adjustedSL = adjustPricePrecision(data.stopLoss, data.symbol);
    orderData.order.stopLossOnFill = { price: adjustedSL.toString() };
    console.log(`SL価格調整: ${data.stopLoss} → ${adjustedSL}`);
  }
  
  if (data.takeProfit) {
    const adjustedTP = adjustPricePrecision(data.takeProfit, data.symbol);
    orderData.order.takeProfitOnFill = { price: adjustedTP.toString() };
    console.log(`TP価格調整: ${data.takeProfit} → ${adjustedTP}`);
  }
  
  console.log('最終注文データ:', JSON.stringify(orderData, null, 2));
  
  return callOandaAPI('POST', `/v3/accounts/${getAccountId()}/orders`, orderData);
}

// 価格精度調整関数
function adjustPricePrecision(price, symbol) {
  const numPrice = parseFloat(price);
  
  // JPYペアかどうかを判定
  const isJPYPair = symbol.includes('JPY');
  
  if (isJPYPair) {
    // JPYペア: 小数点以下3桁
    return Math.round(numPrice * 1000) / 1000;
  } else {
    // 非JPYペア: 小数点以下5桁
    return Math.round(numPrice * 100000) / 100000;
  }
}

function closePosition(symbol) {
  // ポジション確認
  const posResult = callOandaAPI('GET', `/v3/accounts/${getAccountId()}/positions/${symbol}`);
  
  if (!posResult.success) {
    return { success: false, error: 'No position to close' };
  }
  
  const position = posResult.data.position;
  const longUnits = parseFloat(position.long?.units || '0');
  const shortUnits = parseFloat(position.short?.units || '0');
  
  if (longUnits === 0 && shortUnits === 0) {
    return { success: false, error: 'No open positions' };
  }
  
  // 決済データ作成
  const closeData = {};
  if (longUnits > 0) closeData.longUnits = 'ALL';
  if (shortUnits < 0) closeData.shortUnits = 'ALL';
  
  return callOandaAPI('PUT', `/v3/accounts/${getAccountId()}/positions/${symbol}/close`, closeData);
}

// ===========================================
// OANDA API呼び出し
// ===========================================

function callOandaAPI(method, endpoint, payload = null) {
  const token = getProperty('OANDA_API_TOKEN');
  if (!token) throw new Error('API token not configured');
  
  const options = {
    method: method,
    headers: {
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/json'
    },
    muteHttpExceptions: true
  };
  
  if (payload && ['POST', 'PUT'].includes(method)) {
    options.payload = JSON.stringify(payload);
  }
  
  // リトライ機能付きAPI呼び出し
  for (let attempt = 1; attempt <= CONFIG.MAX_RETRIES; attempt++) {
    try {
      console.log(`API呼び出し ${attempt}/${CONFIG.MAX_RETRIES}: ${method} ${endpoint}`);
      
      const response = UrlFetchApp.fetch(CONFIG.OANDA_API_BASE_URL + endpoint, options);
      const responseCode = response.getResponseCode();
      const responseText = response.getContentText();
      
      if (responseCode >= 200 && responseCode < 300) {
        return {
          success: true,
          data: JSON.parse(responseText),
          responseCode: responseCode
        };
      }
      
      // リトライ対象エラーの場合
      if (attempt < CONFIG.MAX_RETRIES && [429, 500, 502, 503, 504].includes(responseCode)) {
        console.log(`リトライ ${attempt}/${CONFIG.MAX_RETRIES} - Status: ${responseCode}`);
        Utilities.sleep(CONFIG.RETRY_DELAY * attempt);
        continue;
      }
      
      return {
        success: false,
        error: `API Error ${responseCode}: ${responseText}`,
        responseCode: responseCode
      };
      
    } catch (error) {
      if (attempt < CONFIG.MAX_RETRIES) {
        console.log(`ネットワークエラー - リトライ ${attempt}/${CONFIG.MAX_RETRIES}`);
        Utilities.sleep(CONFIG.RETRY_DELAY * attempt);
        continue;
      }
      
      return {
        success: false,
        error: `Network Error: ${error.message}`
      };
    }
  }
}

// ===========================================
// ポジション監視システム（SL/TP決済通知）
// ===========================================

function startPositionMonitoring() {
  // 既存のトリガーを削除
  deleteTriggersForFunction('monitorSLTPExecutions');
  
  // 5分間隔で監視を開始
  ScriptApp.newTrigger('monitorSLTPExecutions')
    .timeBased()
    .everyMinutes(CONFIG.MONITOR_INTERVAL)
    .create();
  
  console.log(`✅ SL/TP監視を開始しました（${CONFIG.MONITOR_INTERVAL}分間隔）`);
  discordNotify('📊 監視開始', `SL/TP決済の監視を開始しました（${CONFIG.MONITOR_INTERVAL}分間隔）`);
}

function monitorSLTPExecutions() {
  try {
    // 市場時間外は監視スキップ（通常通貨ペアの時間で判定）
    if (!isMarketOpen()) return;
    
    console.log('=== SL/TP決済監視開始 ===');
    
    // 過去5分間の取引履歴を取得
    const fromTime = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const result = callOandaAPI('GET', `/v3/accounts/${getAccountId()}/transactions?from=${fromTime}&type=ORDER_FILL`);
    
    if (!result.success) {
      console.error('取引履歴取得失敗:', result.error);
      return;
    }
    
    // トランザクションの処理
    const transactions = result.data?.transactions || [];
    console.log(`${transactions.length}件のトランザクションを確認中`);
    
    transactions.forEach(transaction => {
      if (transaction.type === 'ORDER_FILL') {
        checkAndNotifySLTP(transaction);
      }
    });
    
  } catch (error) {
    console.error('SL/TP監視エラー:', error);
    discordNotify('🚨 監視エラー', `SL/TP監視でエラーが発生しました\n${error.message}`, 'error');
  }
}

function checkAndNotifySLTP(transaction) {
  try {
    // 既に通知済みかチェック
    const notifiedKey = `notified_${transaction.id}`;
    if (PropertiesService.getScriptProperties().getProperty(notifiedKey)) {
      return; // 既に通知済み
    }
    
    // SL/TP関連の決済かチェック
    const orderType = getSLTPOrderType(transaction);
    if (!orderType) return; // 通常の決済なのでスキップ
    
    // SL/TP決済の通知
    notifySLTPExecution(transaction, orderType);
    
    // 通知済みフラグを設定（24時間保持）
    PropertiesService.getScriptProperties().setProperty(notifiedKey, 'true', 86400);
    
    console.log(`${orderType}決済を通知: ${transaction.id}`);
    
  } catch (error) {
    console.error('SL/TP通知エラー:', error);
  }
}

function getSLTPOrderType(transaction) {
  const reasonToType = {
    'STOP_LOSS_ORDER': 'STOP_LOSS',
    'TAKE_PROFIT_ORDER': 'TAKE_PROFIT',
    'TRAILING_STOP_LOSS_ORDER': 'TRAILING_STOP'
  };
  
  return reasonToType[transaction.reason] || null;
}

function notifySLTPExecution(transaction, orderType) {
  const typeConfig = {
    'STOP_LOSS': { emoji: '🛑', title: 'ストップロス決済', color: 15158332 },
    'TAKE_PROFIT': { emoji: '🎯', title: 'テイクプロフィット決済', color: 3066993 },
    'TRAILING_STOP': { emoji: '📈', title: 'トレーリングストップ決済', color: 16753920 }
  };
  
  const config = typeConfig[orderType] || { emoji: '❓', title: 'その他決済', color: 6316128 };
  const units = parseFloat(transaction.units);
  const pl = parseFloat(transaction.pl || 0);
  
  const message = `${config.emoji} **${config.title}**\n` +
    `通貨ペア: ${displaySymbol(transaction.instrument)}\n` +
    `${units > 0 ? '📈 ロング' : '📉 ショート'}: ${Math.abs(units).toLocaleString()}単位\n` +
    `決済価格: ${transaction.price}\n` +
    `損益: ${pl >= 0 ? '+' : ''}${pl} USD\n` +
    `注文ID: ${transaction.orderID || transaction.id}`;
  
  // 損益に応じて色を調整
  const finalColor = pl > 0 ? 3066993 : pl < 0 ? 15158332 : config.color;
  
  discordNotify(config.title, message, 'sltp', null, finalColor);
}

// ===========================================
// 市場時間判定（OANDA公式時間準拠）
// ===========================================

function isMarketOpen(symbol = null) {
  const now = new Date();
  
  // UTC時間を取得
  const utcTime = new Date(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds());
  
  // JST時間に変換（UTC + 9時間）
  const jstTime = new Date(utcTime.getTime() + 9 * 60 * 60 * 1000);
  
  const day = jstTime.getDay();
  const hour = jstTime.getHours();
  const minute = jstTime.getMinutes();
  const currentMinutes = hour * 60 + minute;
  
  console.log(`市場時間チェック: ${day}曜日 ${hour}:${String(minute).padStart(2, '0')} JST (UTC: ${utcTime.getHours()}:${String(utcTime.getMinutes()).padStart(2, '0')})`);
  
  const isTryPair = symbol && (symbol.includes('TRY') || symbol.includes('_TRY'));
  
  if (isTryPair) {
    return isMarketOpenForTRY(utcTime, jstTime, day, currentMinutes);
  } else {
    return isMarketOpenForRegular(utcTime, jstTime, day, currentMinutes);
  }
}

// 通常通貨ペアの取引時間判定
function isMarketOpenForRegular(utcTime, jstTime, day, currentMinutes) {
  const isDST = isDaylightSavingTimeUS(utcTime);
  
  // FX市場の正確な営業時間（JST基準）
  const marketHours = isDST ? {
    // 夏時間: 月曜6:00 - 土曜6:00
    mondayOpen: 6 * 60,      // 月曜6:00
    saturdayClose: 6 * 60    // 土曜6:00
  } : {
    // 標準時間: 月曜7:00 - 土曜7:00  
    mondayOpen: 7 * 60,      // 月曜7:00
    saturdayClose: 7 * 60    // 土曜7:00
  };
  
  console.log(`市場時間: ${isDST ? '夏時間' : '標準時間'}`);
  
  // 日曜日は完全クローズ
  if (day === 0) {
    console.log('❌ 日曜日のため市場クローズ');
    return false;
  }
  
  // 月曜日の開始時間チェック
  if (day === 1) {
    if (currentMinutes >= marketHours.mondayOpen) {
      console.log(`✅ 月曜${Math.floor(marketHours.mondayOpen/60)}:${String(marketHours.mondayOpen%60).padStart(2,'0')}以降のため市場オープン`);
      return true;
    } else {
      console.log(`❌ 月曜${Math.floor(marketHours.mondayOpen/60)}:${String(marketHours.mondayOpen%60).padStart(2,'0')}前のため市場クローズ`);
      return false;
    }
  }
  
  // 土曜日の終了時間チェック
  if (day === 6) {
    if (currentMinutes < marketHours.saturdayClose) {
      console.log(`✅ 土曜${Math.floor(marketHours.saturdayClose/60)}:${String(marketHours.saturdayClose%60).padStart(2,'0')}前のため市場オープン`);
      return true;
    } else {
      console.log(`❌ 土曜${Math.floor(marketHours.saturdayClose/60)}:${String(marketHours.saturdayClose%60).padStart(2,'0')}以降のため市場クローズ`);
      return false;
    }
  }
  
  // 火〜金曜日: 24時間オープン
  if (day >= 2 && day <= 5) {
    console.log('✅ 火〜金曜日のため市場オープン');
    return true;
  }
  
  return false;
}

// TRY関連通貨ペアの取引時間判定
function isMarketOpenForTRY(utcTime, jstTime, day, currentMinutes) {
  // TRY関連は土日完全クローズ
  if (day === 0 || day === 6) {
    console.log('❌ 土日のためTRY関連通貨ペアは市場クローズ');
    return false;
  }
  
  // UTC時間で中央ヨーロッパ時間のDST判定
  const isCETDST = isDaylightSavingTimeCET(utcTime);
  
  // TRY関連の正確な取引時間（JST基準）
  const tryMarketHours = isCETDST ? {
    // 中央ヨーロッパ夏時間（CEST）: CET 15:00-24:00（翌日0:00） → JST 22:00-07:00
    startTime: 22 * 60,     // 22:00 JST
    endTime: 7 * 60         // 07:00 JST（翌日）
  } : {
    // 中央ヨーロッパ標準時間（CET）: CET 15:00-24:00（翌日0:00） → JST 23:00-08:00
    startTime: 23 * 60,     // 23:00 JST  
    endTime: 8 * 60         // 08:00 JST（翌日）
  };
  
  console.log(`TRY関連市場時間: ${isCETDST ? '中央ヨーロッパ夏時間' : '中央ヨーロッパ標準時間'}`);
  console.log(`取引時間: ${Math.floor(tryMarketHours.startTime/60)}:${String(tryMarketHours.startTime%60).padStart(2,'0')} - 翌${Math.floor(tryMarketHours.endTime/60)}:${String(tryMarketHours.endTime%60).padStart(2,'0')} JST`);
  
  // 取引時間の判定
  // 開始時間以降（当日）または終了時間以前（翌日早朝）
  const isInTradingHours = currentMinutes >= tryMarketHours.startTime || currentMinutes <= tryMarketHours.endTime;
  
  if (isInTradingHours) {
    const timeRange = isCETDST ? '22:00-翌07:00' : '23:00-翌08:00';
    console.log(`✅ TRY関連取引時間内（${timeRange} JST）`);
    return true;
  } else {
    console.log('❌ TRY関連取引時間外');
    return false;
  }
}

// 米国夏時間判定（UTC時間基準）
function isDaylightSavingTimeUS(utcDate) {
  const year = utcDate.getUTCFullYear();
  
  // 3月第2日曜日 2:00 AM EST = 7:00 UTC
  const marchSecondSunday = getNthSundayOfMonthUTC(year, 2, 2);
  marchSecondSunday.setUTCHours(7, 0, 0, 0); // 7:00 UTC
  
  // 11月第1日曜日 2:00 AM EST = 7:00 UTC
  const novemberFirstSunday = getNthSundayOfMonthUTC(year, 10, 1);
  novemberFirstSunday.setUTCHours(7, 0, 0, 0); // 7:00 UTC
  
  return utcDate >= marchSecondSunday && utcDate < novemberFirstSunday;
}

// 中央ヨーロッパ夏時間判定（UTC時間基準）
function isDaylightSavingTimeCET(utcDate) {
  const year = utcDate.getUTCFullYear();
  
  // 3月最終日曜日 1:00 AM UTC
  const marchLastSunday = getLastSundayOfMonthUTC(year, 2);
  marchLastSunday.setUTCHours(1, 0, 0, 0); // 1:00 UTC
  
  // 10月最終日曜日 1:00 AM UTC
  const octoberLastSunday = getLastSundayOfMonthUTC(year, 9);
  octoberLastSunday.setUTCHours(1, 0, 0, 0); // 1:00 UTC
  
  return utcDate >= marchLastSunday && utcDate < octoberLastSunday;
}

// 指定月の第N日曜日を取得（UTC基準）
function getNthSundayOfMonthUTC(year, month, n) {
  const firstDayOfMonth = new Date(Date.UTC(year, month, 1));
  const firstSunday = new Date(firstDayOfMonth);
  
  const daysUntilSunday = (7 - firstDayOfMonth.getUTCDay()) % 7;
  firstSunday.setUTCDate(1 + daysUntilSunday);
  
  const nthSunday = new Date(firstSunday);
  nthSunday.setUTCDate(firstSunday.getUTCDate() + (n - 1) * 7);
  
  return nthSunday;
}

// 指定月の最終日曜日を取得（UTC基準）
function getLastSundayOfMonthUTC(year, month) {
  const lastDayOfMonth = new Date(Date.UTC(year, month + 1, 0)); // 翌月の0日 = 当月最終日
  const lastSunday = new Date(lastDayOfMonth);
  
  // 最終日から逆算して最後の日曜日を見つける
  const daysBackToSunday = lastDayOfMonth.getUTCDay();
  lastSunday.setUTCDate(lastDayOfMonth.getUTCDate() - daysBackToSunday);
  
  return lastSunday;
}


// ===========================================
// Discord通知システム
// ===========================================

function discordNotify(title, message, type = 'info', tradeData = null, customColor = null) {
  const webhookUrl = getProperty('DISCORD_WEBHOOK_URL');
  if (!webhookUrl) {
    console.log(`通知: ${title} - ${message}`);
    return;
  }
  
  try {
    // 通知タイプに応じた色設定
    const colors = {
      'processing': 3447003,  // 青
      'success': 3066993,     // 緑
      'error': 15158332,      // 赤
      'sltp': 16776960,       // 黄
      'info': 6316128         // グレー
    };
    
    const color = customColor || colors[type] || colors['info'];
    
    // Embedフィールド作成
    const fields = [];
    
    if (tradeData) {
      fields.push(
        { name: 'アクション', value: tradeData.action.toUpperCase(), inline: true },
        { name: '通貨ペア', value: displaySymbol(tradeData.symbol), inline: true },
        { name: '取引量', value: `${Math.abs(tradeData.units).toLocaleString()}単位`, inline: true }
      );
      
      if (tradeData.stopLoss) {
        fields.push({ name: 'ストップロス', value: tradeData.stopLoss.toString(), inline: true });
      }
      if (tradeData.takeProfit) {
        fields.push({ name: 'テイクプロフィット', value: tradeData.takeProfit.toString(), inline: true });
      }
    }
    
    const embed = {
      title: title,
      description: message,
      color: color,
      fields: fields,
      timestamp: new Date().toISOString(),
      footer: { text: 'Auto Trading System' }
    };
    
    const payload = { embeds: [embed] };
    
    UrlFetchApp.fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      payload: JSON.stringify(payload)
    });
    
  } catch (error) {
    console.error('Discord通知エラー:', error);
  }
}

// ===========================================
// ユーティリティ関数
// ===========================================

function getProperty(key) {
  return PropertiesService.getScriptProperties().getProperty(key);
}

function getAccountId() {
  const accountId = getProperty('OANDA_ACCOUNT_ID');
  if (!accountId) throw new Error('Account ID not configured');
  return accountId;
}

function displaySymbol(symbol) {
  return symbol ? symbol.replace('_', '/') : 'Unknown';
}

function respond(statusCode, message, data = null) {
  const response = {
    statusCode: statusCode,
    message: message,
    timestamp: new Date().toISOString()
  };
  
  if (data) response.data = data;
  
  return ContentService
    .createTextOutput(JSON.stringify(response))
    .setMimeType(ContentService.MimeType.JSON);
}

function deleteTriggersForFunction(functionName) {
  ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === functionName)
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));
}

// ===========================================
// テスト・診断機能
// ===========================================

function testConnection() {
  try {
    const result = callOandaAPI('GET', `/v3/accounts/${getAccountId()}`);
    
    if (result.success) {
      console.log('✅ OANDA API接続成功');
      console.log('残高:', result.data.account.balance);
      discordNotify('✅ 接続テスト成功', `OANDA API接続が成功しました\n残高: ${result.data.account.balance} ${result.data.account.currency}`, 'success');
    } else {
      console.log('❌ OANDA API接続失敗:', result.error);
      discordNotify('❌ 接続テスト失敗', `OANDA API接続に失敗しました\nエラー: ${result.error}`, 'error');
    }
    
    return result;
  } catch (error) {
    console.error('接続テストエラー:', error);
    discordNotify('🚨 接続テストエラー', `接続テストでエラーが発生しました\n${error.message}`, 'error');
    return { success: false, error: error.message };
  }
}

function getWebhookURL() {
  const url = ScriptApp.getService().getUrl();
  console.log('Webhook URL:', url);
  discordNotify('📋 Webhook URL取得', `TradingViewで使用するWebhook URL:\n\`\`\`${url}\`\`\``);
  return url;
}

function testWebhook() {
  const testData = {
    postData: {
      contents: JSON.stringify({
        action: "buy",
        symbol: "USDJPY",
        units: 1000,
        stopLoss: 149.50,
        takeProfit: 151.50,
        secret: getProperty('WEBHOOK_SECRET')
      })
    }
  };
  
  console.log('=== Webhookテスト実行 ===');
  const result = doPost(testData);
  console.log('結果:', result.getContent());
  return result;
}

function quickCheck() {
  console.log('=== クイックチェック ===');
  
  const now = new Date();
  const jstTime = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  
  const checks = {
    環境変数: !!(getProperty('OANDA_API_TOKEN') && getProperty('OANDA_ACCOUNT_ID')),
    Discord設定: !!getProperty('DISCORD_WEBHOOK_URL'),
    通常通貨ペア市場: isMarketOpen(),
    TRY関連市場: isMarketOpen('USD_TRY'),
    WebhookURL: !!ScriptApp.getService().getUrl()
  };
  
  console.log('チェック結果:', checks);
  
  const timeInfo = `現在時刻: ${jstTime.getHours()}:${String(jstTime.getMinutes()).padStart(2, '0')} JST`;
  const results = Object.entries(checks).map(([key, value]) => `${key}: ${value ? '✅' : '❌'}`).join('\n');
  
  discordNotify('🔍 システムチェック', 
    `${timeInfo}\n\nシステム状況:\n${results}`, 
    checks.環境変数 && checks.Discord設定 ? 'success' : 'error');
  
  return checks;
}

function initialize() {
  console.log('=== システム初期化 ===');
  discordNotify('🚀 システム初期化開始', 'Auto Trading Systemを初期化しています...');
  
  quickCheck();
  testConnection();
  getWebhookURL();
  startPositionMonitoring();
  
  console.log('✅ 初期化完了');
  discordNotify('✅ 初期化完了', 'Auto Trading Systemの初期化が完了しました', 'success');
}

// 監視停止
function stopMonitoring() {
  deleteTriggersForFunction('monitorSLTPExecutions');
  console.log('⏹️ ポジション監視を停止しました');
  discordNotify('⏹️ 監視停止', 'SL/TP決済監視を停止しました');
}

// システム再起動
function restart() {
  console.log('🔄 システム再起動中...');
  discordNotify('🔄 システム再起動', 'システムを再起動しています...');
  
  stopMonitoring();
  Utilities.sleep(2000);
  initialize();
}

// ===========================================
// 取引時間テスト関数
// ===========================================

function testMarketHours() {
  console.log('=== 取引時間テスト ===');
  
  const now = new Date();
  const jstTime = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  
  // 現在時刻情報
  const timeInfo = `現在時刻: ${jstTime.toLocaleString('ja-JP', {timeZone: 'Asia/Tokyo'})} JST\n` +
    `曜日: ${['日', '月', '火', '水', '木', '金', '土'][jstTime.getDay()]}曜日`;
  
  // 各通貨ペアの取引可能状況
  const testSymbols = ['USD_JPY', 'EUR_USD', 'GBP_JPY', 'USD_TRY', 'EUR_TRY', 'TRY_JPY'];
  const results = testSymbols.map(symbol => {
    const isOpen = isMarketOpen(symbol);
    const isTryPair = symbol.includes('TRY');
    return `${displaySymbol(symbol)}: ${isOpen ? '✅ 取引可能' : '❌ 取引不可'} ${isTryPair ? '(TRY関連)' : '(通常)'}`;
  }).join('\n');
  
  // 夏時間情報
  const isDSTUS = isDaylightSavingTimeUS(jstTime);
  const isDSTCET = isDaylightSavingTimeCET(jstTime);
  const dstInfo = `米国夏時間: ${isDSTUS ? '適用中' : '標準時間'}\n中央ヨーロッパ夏時間: ${isDSTCET ? '適用中' : '標準時間'}`;
  
  console.log(timeInfo);
  console.log('取引可能状況:');
  console.log(results);
  console.log('夏時間情報:');
  console.log(dstInfo);
  
  discordNotify('🕐 取引時間テスト', `${timeInfo}\n\n**取引可能状況:**\n${results}\n\n**夏時間情報:**\n${dstInfo}`);
  
  return {
    currentTime: jstTime.toISOString(),
    isDSTUS: isDSTUS,
    isDSTCET: isDSTCET,
    marketStatus: testSymbols.reduce((acc, symbol) => {
      acc[symbol] = isMarketOpen(symbol);
      return acc;
    }, {})
  };
}

function checkSpecificTime(year, month, day, hour, minute) {
  console.log(`=== 指定時刻の取引時間チェック ===`);
  
  const testTime = new Date(year, month - 1, day, hour, minute);
  const jstTestTime = new Date(testTime.getTime() + 9 * 60 * 60 * 1000);
  
  console.log(`指定時刻: ${jstTestTime.toLocaleString('ja-JP', {timeZone: 'Asia/Tokyo'})} JST`);
  
  // 一時的に現在時刻を指定時刻に設定してテスト
  const originalDate = Date;
  global.Date = function(...args) {
    if (args.length === 0) {
      return jstTestTime;
    }
    return new originalDate(...args);
  };
  global.Date.now = () => jstTestTime.getTime();
  
  const testResults = testMarketHours();
  
  // 元に戻す
  global.Date = originalDate;
  
  return testResults;
}