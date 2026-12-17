import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  type EmbedBuilder,
  type Message
} from 'discord.js';
import { noop } from './common';

/** Sends embed pages with Previous/Next buttons that only the command author can use. */
export async function paginate(message: Message<true>, pages: EmbedBuilder[], timeoutMs = 60_000): Promise<void> {
  if (pages.length === 0) return;
  if (pages.length === 1) {
    await message.channel.send({ embeds: [pages[0]] });
    return;
  }

  let current = 0;
  const withFooter = (index: number) => pages[index].setFooter({ text: `Page ${index + 1} of ${pages.length}` });

  const buttons = () =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('previous')
        .setLabel('<')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(current === 0),
      new ButtonBuilder()
        .setCustomId('next')
        .setLabel('>')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(current === pages.length - 1)
    );

  const reply = await message.channel.send({ embeds: [withFooter(current)], components: [buttons()] });
  const collector = reply.createMessageComponentCollector({ componentType: ComponentType.Button, time: timeoutMs });

  collector.on('collect', async (interaction) => {
    if (interaction.user.id !== message.author.id) {
      await interaction.reply({ content: 'This is not your component.', ephemeral: true }).catch(noop);
      return;
    }

    current += interaction.customId === 'next' ? 1 : -1;
    current = Math.min(Math.max(current, 0), pages.length - 1);
    await interaction.update({ embeds: [withFooter(current)], components: [buttons()] }).catch(noop);
  });

  collector.on('end', () => {
    reply.edit({ components: [] }).catch(noop);
  });
}
