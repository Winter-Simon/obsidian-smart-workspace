import test from "node:test";
import assert from "node:assert/strict";
import { cloneDefaultSettings, migrateSettingsData } from "../src/settings/model.ts";
import {
  buildMailMessage,
  hasMatchingMailCredential,
  mailCredentialFingerprint,
  resolveSmtpConfiguration,
  todoReminderMailMessage,
  validateSmtpConfiguration,
  type MailCredentialState
} from "../src/actions/email-reminder.ts";

test("QQ / 网易邮箱预设使用中国邮箱常用 SMTPS 465", () => {
  const cases = [
    ["qq", "smtp.qq.com"],
    ["netease163", "smtp.163.com"],
    ["netease126", "smtp.126.com"]
  ] as const;
  for (const [provider, host] of cases) {
    const settings = cloneDefaultSettings();
    settings.mailProvider = provider;
    settings.mailSenderAddress = provider === "qq" ? "demo@qq.com" : `demo@${provider === "netease163" ? "163" : "126"}.com`;
    const config = validateSmtpConfiguration(settings);
    assert.equal(config.host, host);
    assert.equal(config.port, 465);
    assert.equal(config.security, "ssl");
    assert.equal(config.to, config.from);
    assert.equal(config.username, config.from);
  }
});

test("自定义 SMTP 保留独立服务器、用户名、STARTTLS 与收件地址", () => {
  const settings = cloneDefaultSettings();
  settings.mailProvider = "custom";
  settings.mailSenderAddress = "sender@example.com";
  settings.mailRecipientAddress = "self@example.net";
  settings.mailSmtpHost = "smtp.example.com";
  settings.mailSmtpPort = 587;
  settings.mailSmtpSecurity = "starttls";
  settings.mailSmtpUsername = "smtp-user";
  assert.deepEqual(resolveSmtpConfiguration(settings), {
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
    username: "smtp-user",
    from: "sender@example.com",
    to: "self@example.net"
  });
});

test("SMTP 配置拒绝无效邮箱与主机，schema 30 迁移默认保持系统提醒", () => {
  const settings = cloneDefaultSettings();
  settings.mailSenderAddress = "bad-address";
  assert.throws(() => validateSmtpConfiguration(settings), /发件邮箱/);
  settings.mailProvider = "custom";
  settings.mailSenderAddress = "ok@example.com";
  settings.mailSmtpHost = "bad host\nMAIL FROM";
  assert.throws(() => validateSmtpConfiguration(settings), /SMTP 服务器/);
  const migrated = migrateSettingsData({ schemaVersion: 29 });
  assert.equal(migrated.todoReminderChannel, "system");
  assert.equal(migrated.mailProvider, "qq");
  assert.equal(migrated.mailSmtpPort, 465);
  assert.equal(migrated.mailSmtpSecurity, "ssl");
});

test("授权码指纹只绑定发件认证配置，不把收件地址当成凭据身份", () => {
  const settings = cloneDefaultSettings();
  settings.mailSenderAddress = "demo@qq.com";
  const fingerprint = mailCredentialFingerprint(settings);
  const state: MailCredentialState = { encryptedSecret: "cipher", fingerprint, updatedAt: 1 };
  assert.equal(hasMatchingMailCredential(state, settings), true);
  settings.mailRecipientAddress = "another@example.com";
  assert.equal(hasMatchingMailCredential(state, settings), true);
  settings.mailSenderAddress = "other@qq.com";
  assert.equal(hasMatchingMailCredential(state, settings), false);
});

test("待办邮件格式保持精简：标题为事项加时间，描述优先，缺省提示今日到期", () => {
  assert.deepEqual(todoReminderMailMessage("学习项目开发的必要知识", "2026-09-16 20:23", "阅读插件架构并做笔记。"), {
    subject: "学习项目开发的必要知识 · 20:23",
    body: "阅读插件架构并做笔记。\n\n由 Smart WorkSpace 本地提醒发送"
  });
  assert.deepEqual(todoReminderMailMessage("学习项目开发的必要知识", "2026-09-16 20:23", ""), {
    subject: "学习项目开发的必要知识 · 20:23",
    body: "该待办今天即将到期。\n\n由 Smart WorkSpace 本地提醒发送"
  });
});

test("邮件正文使用 UTF-8 MIME/base64，中文主题不会作为裸 Header 注入", () => {
  const settings = cloneDefaultSettings();
  settings.mailSenderAddress = "demo@qq.com";
  const config = validateSmtpConfiguration(settings);
  const raw = buildMailMessage(config, { subject: "待办提醒：阅读\r\nBcc: attacker@example.com", body: "现在开始阅读。" });
  assert.match(raw, /Subject: =\?UTF-8\?B\?/);
  assert.doesNotMatch(raw, /\r\nBcc: attacker@example\.com/);
  const encodedBody = raw.split("\r\n\r\n")[1].replace(/\r\n/g, "");
  assert.equal(Buffer.from(encodedBody, "base64").toString("utf8"), "现在开始阅读。");
});
