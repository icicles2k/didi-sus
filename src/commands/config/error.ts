import type { Args, Command } from '@sapphire/framework';
import { EmbedBuilder, type Message } from 'discord.js';
import { Colors } from '../../lib/constants';
import { prisma } from '../../lib/database/prisma';
import { userError } from '../../lib/errors/userError';
import { LifeguardCommand } from '../../lib/structures/LifeguardCommand';
import { truncate } from '../../lib/utils/common';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ErrorLookupCommand extends LifeguardCommand {
  public constructor(context: Command.LoaderContext) {
    super(context, {
      name: 'error',
      description: 'Looks up an error report by the Error ID (UUID) shown to a user. Reports are kept for 30 days.',
      category: 'config',
      ownerOnly: true,
      aliases: ['errorinfo'],
      usage: 'error [id: UUID]',
      examples: ['error 3f2b8c1e-9a4d-4c6e-8b1f-2d7a5e9c0b34']
    });
  }

  public override async messageRun(message: Message<true>, args: Args) {
    if (args.finished) throw userError('You must provide an error ID.');
    const id = (await args.pick('string')).toLowerCase();
    if (!UUID.test(id)) throw userError('That is not a valid error ID.');

    const report = await prisma.errorReport.findUnique({ where: { id } });
    if (!report) throw userError('No error report was found with this ID (reports are deleted after 30 days).');

    const embed = new EmbedBuilder()
      .setColor(Colors.error)
      .setTitle(`Error ${report.id}`)
      .addFields(
        { name: 'Where', value: report.command ?? 'unknown', inline: true },
        { name: 'When', value: `<t:${Math.floor(report.createdAt.getTime() / 1000)}:F>`, inline: true },
        { name: 'User', value: report.userId ? `<@${report.userId}> (${report.userId})` : 'n/a', inline: true },
        { name: 'Error', value: `\`\`\`${truncate(`${report.name}: ${report.message}`, 900)}\`\`\`` }
      );

    if (report.stack) embed.addFields({ name: 'Stack', value: `\`\`\`${truncate(report.stack, 900)}\`\`\`` });

    await message.channel.send({ embeds: [embed] });
  }
}
