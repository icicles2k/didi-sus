import type { Message, GuildMember } from 'discord.js';
import { automodConfig as config } from '../../config/automod';
import { reportError } from '../errors/reporter';
import { logger } from '../logging/logger';
import { banUser, timeoutMember, warnMember, type Actor } from '../moderation/actions';
import { countActiveWarns, countAutomodTimeouts, countRecentWarns } from '../moderation/infractions';
import { isStaff } from '../permissions';
import { noop, plural } from '../utils/common';
import { wordFilter } from './wordFilter';

type ViolationKind = 'duplicate' | 'links' | 'emoji' | 'walltext' | 'severe' | 'filtered';

interface Violation {
  kind: ViolationKind;
  /** Reason stored on the infraction. */
  reason: string;
  /** Short explanation shown to the user in the channel. */
  notice: string;
}

const NOTICES: Record<ViolationKind, string> = {
  duplicate: 'you are not allowed to send duplicate messages. Continuing will result in a mute.',
  links: 'you are not allowed to send links. Continuing will result in a mute.',
  emoji: 'you are not allowed to send excessive emojis. Continuing will result in a mute.',
  walltext: 'you are not allowed to send walls of text. Continuing will result in a mute.',
  severe: 'your message violated the rules and you have been muted.',
  filtered: 'you are not allowed to send prohibited words. Continuing will result in a mute.'
};

const LINK_REGEX = /(?:https?:\/\/[^\s<>]+|(?:discord(?:app)?\.com\/invite|discord\.gg)\/[^\s<>]+)/gi;
const EMOJI_REGEX = /<a?:\w+:\d+>|\p{Extended_Pictographic}/gu;

export class Automod {
  private readonly recent = new Map<string, { content: string; at: number }[]>();
  private readonly busy = new Set<string>();

  /** Looks at a message and punishes it if it breaks a rule. Never throws. */
  public async handle(message: Message): Promise<void> {
    try {
      if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;

      const member = message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
      if (!member || isStaff(member)) return;

      const violation = this.detect(message);
      if (!violation) return;

      await this.punish(message as Message<true>, member, violation);
    } catch (error) {
      await reportError(error, { source: 'automod', message });
    }
  }

  /** Forget old duplicate-tracking data. Called periodically. */
  public prune(): void {
    const cutoff = Date.now() - config.duplicateWindowMs;
    for (const [userId, entries] of this.recent) {
      const fresh = entries.filter((entry) => entry.at >= cutoff);
      if (fresh.length === 0) this.recent.delete(userId);
      else this.recent.set(userId, fresh);
    }
  }

  private detect(message: Message): Violation | null {
    const { content } = message;

    // Duplicates are always tracked, even when another rule fires first.
    const duplicate = this.trackDuplicate(message.author.id, content);
    if (duplicate) {
      return { kind: 'duplicate', reason: '[Automod] Sending duplicate messages.', notice: NOTICES.duplicate };
    }

    if (this.containsBlockedLink(content)) {
      return { kind: 'links', reason: '[Automod] Sending links.', notice: NOTICES.links };
    }

    if ((content.match(EMOJI_REGEX) ?? []).length > config.maxEmojis) {
      return { kind: 'emoji', reason: '[Automod] Excessive emojis.', notice: NOTICES.emoji };
    }

    if (content.split('\n').length > config.maxLines || content.length > config.maxCharacters) {
      return {
        kind: 'walltext',
        reason: '[Automod] Sending "walls" of spam or chaining messages.',
        notice: NOTICES.walltext
      };
    }

    if (wordFilter.matchSevere(content)) {
      return { kind: 'severe', reason: '[Automod] Use of racist terms.', notice: NOTICES.severe };
    }

    if (wordFilter.matchFiltered(content)) {
      return { kind: 'filtered', reason: '[Automod] Use of prohibited words.', notice: NOTICES.filtered };
    }

    return null;
  }

  private trackDuplicate(userId: string, content: string): boolean {
    if (!content.trim()) return false;

    const now = Date.now();
    const entries = (this.recent.get(userId) ?? []).filter((entry) => now - entry.at <= config.duplicateWindowMs);
    const duplicates = entries.filter((entry) => entry.content === content).length;

    entries.push({ content, at: now });
    this.recent.set(userId, entries);

    return duplicates >= config.duplicateThreshold;
  }

  private containsBlockedLink(content: string): boolean {
    const links = content.match(LINK_REGEX);
    if (!links) return false;

    return links.some((link) => {
      const host = link.replace(/^https?:\/\//i, '').split(/[/?#]/)[0].toLowerCase();
      return !config.allowedLinkDomains.some((domain) => host === domain || host.endsWith(`.${domain}`));
    });
  }

  private async punish(message: Message<true>, member: GuildMember, violation: Violation): Promise<void> {
    await message.delete().catch(noop);

    // While one violation is being processed, extra messages are only deleted.
    if (this.busy.has(member.id)) return;
    this.busy.add(member.id);

    try {
      const actor: Actor = { id: message.client.user.id, name: message.client.user.username };

      await this.notify(message, violation.notice);

      if (violation.kind === 'severe') {
        await this.mute(member, actor, config.escalation.severeWordMuteMs, violation.reason, message.content);
        return;
      }

      await warnMember({
        guild: message.guild,
        member,
        actor,
        reason: violation.reason,
        source: 'AUTOMOD',
        content: message.content,
        expiresInDays: config.warnExpiresInDays,
        additionalInfo: null // automod warnings do not need the appeal text
      });

      await this.escalate(member, actor, message.content);
    } finally {
      this.busy.delete(member.id);
    }
  }

  private async notify(message: Message<true>, notice: string): Promise<void> {
    if (!message.channel.isSendable()) return;
    const sent = await message.channel
      .send({ content: `<@${message.author.id}>, ${notice}`, allowedMentions: { users: [message.author.id] } })
      .catch(() => null);
    if (sent) setTimeout(() => sent.delete().catch(noop), 5000);
  }

  /** Turns repeated warnings into mutes, and repeated mutes into a ban. */
  private async escalate(member: GuildMember, actor: Actor, content: string): Promise<void> {
    const { escalation } = config;
    const guildId = member.guild.id;

    const recentWarns = await countRecentWarns(guildId, member.id, escalation.recentWarnWindowMs);
    if (recentWarns >= escalation.recentWarnLimit) {
      await this.mute(member, actor, escalation.recentWarnMuteMs, `[Automod] Exceeding ${plural(escalation.recentWarnLimit, 'warn')} within 5 minutes.`, content);
      return;
    }

    const activeWarns = await countActiveWarns(guildId, member.id);
    if (activeWarns >= escalation.activeWarnLimit) {
      await this.mute(member, actor, escalation.activeWarnMuteMs, `[Automod] Exceeding ${escalation.activeWarnLimit} warnings.`, content);
      return;
    }

    const mutes = await countAutomodTimeouts(guildId, member.id, escalation.monthWindowMs);
    if (mutes >= escalation.monthlyMuteLimit) await this.ban(member, actor);
  }

  private async mute(member: GuildMember, actor: Actor, durationMs: number, reason: string, content: string): Promise<void> {
    const { escalation } = config;

    if (!member.moderatable) {
      logger.warn(`Automod could not mute ${member.user.username} (${member.id}): my role is not high enough.`);
      return;
    }

    const previousMutes = await countAutomodTimeouts(member.guild.id, member.id, escalation.monthWindowMs);
    const mutesLeft = escalation.monthlyMuteLimit - (previousMutes + 1);

    await timeoutMember({
      guild: member.guild,
      member,
      actor,
      reason,
      source: 'AUTOMOD',
      content,
      durationMs,
      dmFields: [
        {
          name: 'Additional Information',
          value:
            mutesLeft > 0
              ? `You have ${plural(mutesLeft, 'more automute')} left this month before you get banned.`
              : 'This was your last automute this month. Your next violation will get you banned.'
        }
      ]
    });

    if (mutesLeft <= 0) await this.ban(member, actor);
  }

  private async ban(member: GuildMember, actor: Actor): Promise<void> {
    if (!member.bannable) {
      logger.warn(`Automod could not ban ${member.user.username} (${member.id}): my role is not high enough.`);
      return;
    }

    await banUser({
      guild: member.guild,
      user: member.user,
      inGuild: true,
      actor,
      reason: `[Automod] Exceeding ${config.escalation.monthlyMuteLimit} automod mutes within a month.`,
      source: 'AUTOMOD'
    });
  }
}

export const automod = new Automod();
